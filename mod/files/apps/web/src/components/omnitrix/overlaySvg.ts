import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * Turns an icon component into an image data URL for the overlay windows, which have neither
 * React nor the app's stylesheet. `color` stands in for the CSS the icon would have inherited.
 */
export function svgElementToDataUrl(element: ReactElement, color: string): string | null {
  const svg = /<svg[\s\S]*<\/svg>/.exec(renderToStaticMarkup(element))?.[0];
  if (!svg) return null;
  const markup = svg.replace(/^<svg([^>]*)>/, (_match, attributes: string) => {
    const kept = attributes.replace(/\s(xmlns|fill|color|class)="[^"]*"/g, "");
    // Stroke icons (lucide) keep fill="none"; filled logos take the brand color.
    const fill = / stroke="/.test(kept) ? "none" : color;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" fill="${fill}" color="${color}"${kept}>` +
      "<style>[data-icon-detail]{fill:var(--path-dark)}</style>"
    );
  });
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}
