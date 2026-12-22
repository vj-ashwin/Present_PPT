import { evaluate } from "@mdx-js/mdx";
import type { ComponentProps } from "react";
import * as runtime from "react/jsx-runtime";

const components = {
  h2: (props: ComponentProps<"h2">) => (
    <h2 className="mt-10 text-xl font-semibold text-slate-900" {...props} />
  ),
  h3: (props: ComponentProps<"h3">) => (
    <h3 className="mt-6 text-base font-semibold text-slate-900" {...props} />
  ),
  p: (props: ComponentProps<"p">) => <p className="mt-4" {...props} />,
  ul: (props: ComponentProps<"ul">) => <ul className="mt-4 list-disc pl-5" {...props} />,
  ol: (props: ComponentProps<"ol">) => <ol className="mt-4 list-decimal pl-5" {...props} />,
  a: (props: ComponentProps<"a">) => <a className="underline underline-offset-4" {...props} />,
  img: ({ alt, ...props }: ComponentProps<"img">) => (
    // eslint-disable-next-line @next/next/no-img-element -- guide screenshots have no known size
    <img className="mt-6 max-w-full border border-slate-200" alt={alt ?? ""} {...props} />
  ),
};

type Tree = { children: Array<{ type: string; depth?: number }> };

/** Places one break before the middle second-level heading, never at the top. */
function remarkAdBreak() {
  return (tree: Tree) => {
    const headings = tree.children.flatMap((node, index) =>
      node.type === "heading" && node.depth === 2 ? [index] : [],
    );
    if (headings.length < 2) return;
    const adBreak = { type: "mdxJsxFlowElement", name: "AdBreak", attributes: [], children: [] };
    tree.children.splice(headings[Math.floor(headings.length / 2)], 0, adBreak);
  };
}

/** MDX is executed as code, so only repository files may be passed here. */
export async function GuideBody({
  source,
  adBreak,
}: {
  source: string;
  adBreak?: React.ReactNode;
}) {
  const { default: Content } = await evaluate(source, {
    ...runtime,
    remarkPlugins: adBreak ? [remarkAdBreak] : [],
  });
  return (
    <div className="leading-7 text-slate-700">
      <Content components={{ ...components, AdBreak: () => adBreak }} />
    </div>
  );
}
