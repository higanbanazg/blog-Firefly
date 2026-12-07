import type { CollectionEntry } from "astro:content";
import { getSortedPosts } from "@utils/content-utils";
import { formatPostMarkdownSection } from "@utils/llms-utils";
import { removeFileExtension } from "@utils/url-utils";
import type { APIContext, GetStaticPaths } from "astro";
import { siteConfig } from "@/config";

/**
 * /markdown/<slug>.md —— 面向 AI 搜索引擎与 Agent 的单篇纯净 Markdown 端点。
 *
 * 与文章页 <head> 中的 <link rel="alternate" type="text/markdown" ...> 及 /llms.txt 配合，
 * 让 AI 爬虫在文章增多后也能按需单篇拉取低噪声正文，无需每次下载整站 /llms-full.txt。
 */
export const prerender: boolean = true;

export const getStaticPaths: GetStaticPaths = async () => {
	const posts = (await getSortedPosts()).filter((post) => !post.data.password);
	return posts.map((post) => {
		const slug = removeFileExtension(post.id);
		return {
			params: { slug: `${slug}.md` },
			props: { post },
		};
	});
};

export function GET({
	props,
}: APIContext<{ post: CollectionEntry<"posts"> }>): Response {
	const site = import.meta.env.SITE || siteConfig.site_url;
	const section = formatPostMarkdownSection(props.post, site, "#");
	const content = `${section}\n\n---\n\n> 来源：${siteConfig.title}（${site}）｜引用请保留原文链接。\n`;

	return new Response(content, {
		headers: {
			"Content-Type": "text/markdown; charset=utf-8",
		},
	});
}
