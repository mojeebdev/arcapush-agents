"use client";
import { createElement, useEffect } from "react";

/** `<Helper />` for React and Next.js. Everything it shows comes from your server, so there is nothing secret to pass here.
 * `inline` sets it in the page, always open, instead of floating in the corner. */
export function Helper({ endpoint = "/api/helper", inline = false }: { endpoint?: string; inline?: boolean }) {
  useEffect(() => {
    void import("./widget.ts");
  }, []);
  return createElement("arcapush-helper", { endpoint, ...(inline ? { inline: "" } : {}) });
}
