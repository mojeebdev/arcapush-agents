"use client";
import { createElement, useEffect } from "react";

/** `<Helper />` for React and Next.js. Everything it shows comes from your server, so there is nothing secret to pass here. */
export function Helper({ endpoint = "/api/helper" }: { endpoint?: string }) {
  useEffect(() => {
    void import("./widget.ts");
  }, []);
  return createElement("arcapush-helper", { endpoint });
}
