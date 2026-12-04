import { describe, expect, it } from 'vitest';
import {
  markdownToPlainText,
  parseMarkdown,
  parseMarkdownInline,
  safeLinkHref,
} from '@pulseboard/shared';

describe('markdown parser and sanitisation', () => {
  it('parses inline emphasis, code and links', () => {
    const tokens = parseMarkdownInline(
      'Use **bold**, *italic*, `npm test` and [docs](https://example.com/guide).',
    );
    expect(tokens.some((token) => token.type === 'strong')).toBe(true);
    expect(tokens.some((token) => token.type === 'em')).toBe(true);
    expect(tokens.some((token) => token.type === 'code' && token.text === 'npm test')).toBe(true);
    const link = tokens.find((token) => token.type === 'link');
    expect(link && link.type === 'link' ? link.href : null).toBe('https://example.com/guide');
  });

  it('only allows absolute http(s) links', () => {
    expect(safeLinkHref('https://example.com')).toBe('https://example.com/');
    expect(safeLinkHref('http://localhost:3001/path?a=1')).toBe('http://localhost:3001/path?a=1');
    expect(safeLinkHref('javascript:alert(1)')).toBeNull();
    expect(safeLinkHref('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeLinkHref('/relative/path')).toBeNull();
    expect(safeLinkHref('')).toBeNull();

    const tokens = parseMarkdownInline('[click](javascript:alert(1))');
    expect(tokens.some((token) => token.type === 'link')).toBe(false);
    expect(tokens.map((token) => (token.type === 'text' ? token.text : '')).join('')).toContain(
      '[click]',
    );
  });

  it('keeps raw HTML as literal text instead of parsing it', () => {
    const tokens = parseMarkdownInline('<script>alert(1)</script> **safe**');
    expect(tokens[0]).toMatchObject({ type: 'text', text: '<script>alert(1)</script> ' });
    expect(tokens.some((token) => token.type === 'strong')).toBe(true);
  });

  it('parses headings, quotes, lists, paragraphs and fences', () => {
    const blocks = parseMarkdown(
      [
        '# Title',
        '',
        'A paragraph with **weight**.',
        '',
        '> quoted line',
        '',
        '- first',
        '- second',
        '',
        '1. one',
        '2. two',
        '',
        '```ts',
        'const x = 1;',
        '```',
      ].join('\n'),
    );

    expect(blocks.map((block) => block.type)).toEqual([
      'heading',
      'paragraph',
      'quote',
      'list',
      'list',
      'code',
    ]);
    const lists = blocks.filter((block) => block.type === 'list');
    expect(lists[0] && lists[0].type === 'list' ? lists[0].ordered : null).toBe(false);
    expect(lists[1] && lists[1].type === 'list' ? lists[1].ordered : null).toBe(true);
    const code = blocks.find((block) => block.type === 'code');
    expect(code && code.type === 'code' ? code.text : '').toBe('const x = 1;');
    expect(code && code.type === 'code' ? code.lang : null).toBe('ts');
  });

  it('flattens markdown to readable plain text', () => {
    const text = markdownToPlainText(
      '# Heading\n\nSome **bold** and a [link](https://example.com).\n\n- one\n- two',
    );
    expect(text).toContain('Heading');
    expect(text).toContain('Some bold and a link.');
    expect(text).toContain('one');
    expect(text).toContain('two');
    expect(text).not.toContain('**');
    expect(text).not.toContain('](');
  });
});
