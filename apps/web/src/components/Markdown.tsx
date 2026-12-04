import type { MarkdownBlock, MarkdownInline } from '@pulseboard/shared';
import { parseMarkdown } from '@pulseboard/shared';

function Inline({ tokens }: { tokens: MarkdownInline[] }) {
  return (
    <>
      {tokens.map((token, index) => {
        switch (token.type) {
          case 'text':
            return <span key={index}>{token.text}</span>;
          case 'strong':
            return (
              <strong key={index} className="font-semibold text-slate-100">
                <Inline tokens={token.children} />
              </strong>
            );
          case 'em':
            return (
              <em key={index} className="italic">
                <Inline tokens={token.children} />
              </em>
            );
          case 'code':
            return (
              <code
                key={index}
                className="rounded bg-white/[0.09] px-1 py-0.5 font-mono text-[0.88em] text-indigo-200"
              >
                {token.text}
              </code>
            );
          case 'link':
            return (
              <a
                key={index}
                href={token.href}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-indigo-300 underline decoration-indigo-400/40 underline-offset-2 transition hover:text-indigo-200"
              >
                <Inline tokens={token.children} />
              </a>
            );
          default:
            return null;
        }
      })}
    </>
  );
}

function Block({ block }: { block: MarkdownBlock }) {
  switch (block.type) {
    case 'paragraph':
      return (
        <p className="break-words leading-relaxed">
          <Inline tokens={block.children} />
        </p>
      );
    case 'heading': {
      const className =
        block.level === 1
          ? 'text-[15px] font-semibold text-white'
          : block.level === 2
            ? 'text-[13.5px] font-semibold text-slate-100'
            : 'text-[12.5px] font-semibold uppercase tracking-wide text-slate-300';
      return (
        <p className={className}>
          <Inline tokens={block.children} />
        </p>
      );
    }
    case 'code':
      return (
        <pre className="overflow-x-auto rounded-lg border border-white/[0.07] bg-ink-950/70 p-2.5 font-mono text-[11.5px] leading-relaxed text-slate-300">
          <code>{block.text}</code>
        </pre>
      );
    case 'quote':
      return (
        <blockquote className="border-l-2 border-indigo-400/40 pl-3 text-slate-400 italic">
          <Inline tokens={block.children} />
        </blockquote>
      );
    case 'list': {
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          className={`space-y-1 pl-5 ${block.ordered ? 'list-decimal' : 'list-disc'} marker:text-slate-600`}
        >
          {block.items.map((item, index) => (
            <li key={index} className="break-words leading-relaxed">
              <Inline tokens={item} />
            </li>
          ))}
        </Tag>
      );
    }
    default:
      return null;
  }
}

/**
 * Renders the shared markdown AST. The parser never emits raw HTML, and links
 * are restricted to http(s) with rel="noopener noreferrer" on every anchor.
 */
export function Markdown({
  source,
  className = '',
  empty = '',
}: {
  source: string;
  className?: string;
  empty?: string;
}) {
  const blocks = parseMarkdown(source);
  if (blocks.length === 0) {
    return empty ? <p className="text-[12px] text-slate-600">{empty}</p> : null;
  }
  return (
    <div className={`space-y-2 break-words text-[12.5px] text-slate-300 ${className}`}>
      {blocks.map((block, index) => (
        <Block key={index} block={block} />
      ))}
    </div>
  );
}
