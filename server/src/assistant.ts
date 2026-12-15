/** Conversation with Claude: streaming tool loop over the tax, return and account tools. */
import Anthropic from "@anthropic-ai/sdk";
import { EFFORT, MODEL } from "./config.js";
import { buildSystemPrompt, profileBlock } from "./prompts.js";
import { INVESTMENT_TOOLS, RETURN_TOOLS, runInvestmentTool, runReturnTool, runTaxTool, TAX_TOOLS, validateInput } from "./tools.js";

type Tool = Anthropic.Beta.BetaTool;
type Message = Anthropic.Beta.BetaMessageParam;
type Block = Anthropic.Beta.BetaContentBlockParam;

const MAX_TOKENS = 64000;
const MAX_TOOL_ROUNDS = 16;
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export type ChatEvent =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "tool"; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; name: string; ok: boolean; error?: string }
  | { type: "draft_updated"; tax_year: string }
  | { type: "investments_updated" }
  | { type: "notice"; text: string }
  | { type: "error"; text: string }
  | { type: "done" };

export interface ExtraTools {
  tools: Tool[];
  run: (name: string, input: Record<string, unknown>) => Promise<string>;
}

export class Conversation {
  messages: Message[] = [];
  private system: Anthropic.Beta.BetaTextBlockParam[];
  private tools: Tool[];

  constructor(
    private client: Anthropic,
    profileText = "",
    private extra?: ExtraTools,
  ) {
    this.system = [{ type: "text", text: buildSystemPrompt(), cache_control: { type: "ephemeral", ttl: "1h" } }];
    if (profileText.trim()) this.system.push({ type: "text", text: profileBlock(profileText) });
    this.tools = [...TAX_TOOLS, ...RETURN_TOOLS, ...INVESTMENT_TOOLS, ...(extra?.tools ?? [])];
  }

  private async runTool(name: string, input: Record<string, unknown>): Promise<string> {
    if (TAX_TOOLS.some((t) => t.name === name)) return runTaxTool(name, input);
    if (RETURN_TOOLS.some((t) => t.name === name)) return runReturnTool(name, input);
    if (INVESTMENT_TOOLS.some((t) => t.name === name)) return runInvestmentTool(name, input);
    const tool = this.extra?.tools.find((t) => t.name === name);
    if (!tool || !this.extra) throw new Error(`Unknown tool ${name}`);
    validateInput(tool, input);
    return this.extra.run(name, input);
  }

  /** Add a user turn and stream events. History is append-only so thinking blocks and the cache stay valid. */
  async *send(text: string, attachments: Block[][], signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    const content: Block[] = [...attachments.flat(), { type: "text", text }];
    const start = this.messages.length;
    this.messages.push({ role: "user", content });
    try {
      yield* this.turn(start, signal);
    } catch (err) {
      this.messages.length = start; // drop the failed turn
      yield { type: "error", text: describeError(err) };
    }
    yield { type: "done" };
  }

  private async *turn(start: number, signal?: AbortSignal): AsyncGenerator<ChatEvent> {
    let parseRetries = 0;
    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      const stream = this.client.beta.messages.stream(
        {
          model: MODEL,
          max_tokens: MAX_TOKENS,
          system: this.system,
          messages: this.messages,
          tools: this.tools,
          thinking: { type: "adaptive", display: "summarized" },
          output_config: { effort: EFFORT },
          cache_control: { type: "ephemeral" },
          betas: [FALLBACK_BETA],
          fallbacks: "default",
        },
        { signal },
      );

      let message: Anthropic.Beta.BetaMessage;
      try {
        for await (const event of stream) {
          if (event.type === "content_block_delta") {
            if (event.delta.type === "text_delta") yield { type: "text", text: event.delta.text };
            else if (event.delta.type === "thinking_delta") yield { type: "thinking", text: event.delta.thinking };
          }
        }
        message = await stream.finalMessage();
        parseRetries = 0;
      } catch (err) {
        // A tool input that could not be parsed, or a dropped connection: re-issue the turn a couple of times.
        if (err instanceof Anthropic.APIError || signal?.aborted || parseRetries++ >= 2) throw err;
        yield { type: "notice", text: "Connection interrupted; retrying." };
        continue;
      }

      if (message.stop_reason === "refusal") {
        this.messages.length = start;
        yield { type: "error", text: "Claude declined this request. Try rephrasing it." };
        return;
      }
      const toolUses = message.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
      if (message.stop_reason === "max_tokens") {
        // A tool input cut off here may still look valid, so never run it.
        if (toolUses.length) {
          this.messages.length = start;
          yield { type: "error", text: "The answer was too long and got cut off. Try asking for one part at a time." };
          return;
        }
        this.messages.push({ role: "assistant", content: message.content as Block[] });
        yield { type: "notice", text: "The answer hit the length limit and was cut off. Ask it to continue." };
        return;
      }
      this.messages.push({ role: "assistant", content: message.content as Block[] });
      if (message.stop_reason === "pause_turn") continue;
      if (message.stop_reason !== "tool_use" || toolUses.length === 0) return;

      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const block of toolUses) {
        const input = (block.input ?? {}) as Record<string, unknown>;
        yield { type: "tool", name: block.name, input: redactForUi(block.name, input) };
        try {
          const output = await this.runTool(block.name, input);
          results.push({ type: "tool_result", tool_use_id: block.id, content: output });
          yield { type: "tool_result", name: block.name, ok: true };
          if (block.name === "update_return_draft") yield { type: "draft_updated", tax_year: String(input.tax_year) };
          if (block.name === "send_investments_to_return") yield { type: "draft_updated", tax_year: "2026-27" };
          if (block.name === "add_indian_investment_records" || block.name === "send_investments_to_return") yield { type: "investments_updated" };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          results.push({ type: "tool_result", tool_use_id: block.id, content: msg, is_error: true });
          yield { type: "tool_result", name: block.name, ok: false, error: msg };
        }
      }
      this.messages.push({ role: "user", content: results });
    }
    yield { type: "notice", text: "Stopped after many steps in one answer. Say 'continue' to carry on." };
  }
}

/** Show only short, non-sensitive parts of a tool's input in the UI. */
function redactForUi(name: string, input: Record<string, unknown>): Record<string, unknown> {
  if (name === "update_return_draft") return { tax_year: input.tax_year, section: input.section, rows: Array.isArray(input.rows) ? input.rows.length : undefined };
  const out: Record<string, unknown> = {};
  for (const k of ["query", "id", "site", "tax_year", "regime"]) if (k in input) out[k] = input[k];
  return out;
}

function describeError(err: unknown): string {
  if (err instanceof Error && err.message === "NO_API_KEY") return "Add your Claude API key in Settings first.";
  if (err instanceof Anthropic.AuthenticationError) return "Your Claude API key was rejected. Check it in Settings.";
  if (err instanceof Anthropic.PermissionDeniedError) return "Your API key is not allowed to use this model.";
  if (err instanceof Anthropic.RateLimitError) return "The Claude API is rate limiting requests. Wait a minute and try again.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the Claude API. Check your internet connection.";
  if (err instanceof Anthropic.APIError) return `Claude API error ${err.status ?? ""}: ${err.message}`;
  if (err instanceof Error && err.name === "AbortError") return "Stopped.";
  return "Something went wrong while answering. Try again.";
}
