import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Renders Claude's answers. Raw HTML is not rendered; links open in the system browser. */
export default function Markdown({ text }: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ href, children }) => (
            <a href={href && /^https:\/\//.test(href) ? href : undefined} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          img: () => null,
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  );
}
