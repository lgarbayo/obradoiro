import type { ComponentProps } from "react";
import Markdown, { type Components } from "react-markdown";
import gfm from "remark-gfm";

/**
 * What an agent has written, as Markdown. Agents read all sorts of things, so nothing in here is
 * loaded or run: HTML is left as text, and pictures become links.
 */
export function Prose({ children }: { children: string }) {
  return (
    <div className="prose">
      <Markdown remarkPlugins={[gfm]} components={components}>
        {children}
      </Markdown>
    </div>
  );
}

const Heading = ({ children }: ComponentProps<"h4">) => <h4>{children}</h4>;

const components: Components = {
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
  // Most links in a report are paths to files, and there is nowhere to open those from here.
  a: ({ href, children }) =>
    isWeb(href) ? (
      <a href={href} target="_blank" rel="noreferrer">
        {children}
      </a>
    ) : (
      <code title={href}>{children}</code>
    ),
  img: ({ src, alt }) =>
    typeof src === "string" && isWeb(src) ? (
      <a href={src} target="_blank" rel="noreferrer">
        {alt || "Picture"}
      </a>
    ) : (
      <code>{alt || "Picture"}</code>
    ),
  table: ({ children }) => (
    <div className="table">
      <table>{children}</table>
    </div>
  ),
};

const isWeb = (url = "") => /^https?:\/\//.test(url);
