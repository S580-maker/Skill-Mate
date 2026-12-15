import type { DetailedHTMLProps, HTMLAttributes } from "react";

// <skillflex-illustration> is defined by illustrations.js (a classic script).
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      "skillflex-illustration": DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & { name: string; loading?: "eager" | "lazy" };
    }
  }
}
