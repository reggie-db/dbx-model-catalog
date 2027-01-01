import { type CSSProperties, Fragment, useEffect, useState } from "react";
import { type HighlighterCore, type ThemedToken, createHighlighterCore } from "shiki/core";
import { createJavaScriptRegexEngine } from "shiki/engine/javascript";

let highlighter: Promise<HighlighterCore> | undefined;

/** Create one Shiki highlighter, with only the JSON grammar and themes, on first use. */
function loadHighlighter() {
  highlighter ??= createHighlighterCore({
    themes: [
      import("shiki/themes/github-light-high-contrast.mjs"),
      import("shiki/themes/github-dark-high-contrast.mjs"),
    ],
    langs: [import("shiki/langs/json.mjs")],
    engine: createJavaScriptRegexEngine(),
  });
  return highlighter;
}

/** Syntax-highlighted JSON, shown as plain text until the highlighter loads. */
export function JsonBlock({ json, className }: { json: string; className?: string }) {
  const [highlighted, setHighlighted] = useState<{ json: string; lines: ThemedToken[][] } | null>(null);

  useEffect(() => {
    let active = true;
    void loadHighlighter().then(shiki => {
      const { tokens } = shiki.codeToTokens(json, {
        lang: "json",
        themes: { light: "github-light-high-contrast", dark: "github-dark-high-contrast" },
        defaultColor: false,
      });
      if (active) setHighlighted({ json, lines: tokens });
    });
    return () => {
      active = false;
    };
  }, [json]);

  return (
    <pre className={className}>
      <code>
        {highlighted?.json === json
          ? highlighted.lines.map((line, lineIndex) => (
            <Fragment key={lineIndex}>
              {lineIndex > 0 ? "\n" : null}
              {line.map((token, index) => (
                <span key={index} style={token.htmlStyle as CSSProperties}>{token.content}</span>
              ))}
            </Fragment>
          ))
          : json}
      </code>
    </pre>
  );
}
