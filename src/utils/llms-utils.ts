import type { CollectionEntry } from "astro:content";
import { profileConfig, siteConfig } from "@/config";
import { formatDateToYYYYMMDD } from "./date-utils";
import { removeFileExtension } from "./url-utils";

/**
 * 清理 Markdown 正文中的内联 HTML 包装与相对路径配图语法，保留代码块、标题层级与列表结构，
 * 便于大语言模型（GEO）低噪声提取步骤、命令与 FAQ。
 */
export function cleanMarkdownForLlm(body: string): string {
	return body
		.replace(/<span[^>]*>([\s\S]*?)<\/span>/gi, "$1")
		.replace(/!\[([^\]]*)\]\([^)]+\)/g, (_, alt: string) =>
			alt.trim() ? `[配图：${alt.trim()}]` : "",
		)
		.replace(/\n{3,}/g, "\n\n")
		.trim();
}

/**
 * 生成单篇公开文章的独立 Markdown 文档（用于 /markdown/<slug>.md 与 /llms-full.txt 复用结构）。
 */
export function formatPostMarkdownSection(
	post: CollectionEntry<"posts">,
	site: string | URL,
	headingLevel: "#" | "##" = "##",
): string {
	const slug = removeFileExtension(post.id);
	const postUrl = new URL(`/posts/${slug}/`, site).href;
	const meta: string[] = [
		`- 原文链接：${postUrl}`,
		`- 作者：${post.data.author || profileConfig.name}（${siteConfig.title}）`,
		`- 发布日期：${formatDateToYYYYMMDD(post.data.published)}`,
	];
	if (post.data.updated) {
		meta.push(`- 更新日期：${formatDateToYYYYMMDD(post.data.updated)}`);
	}
	if (post.data.category) {
		meta.push(`- 分类：${post.data.category}`);
	}
	if (post.data.tags.length > 0) {
		meta.push(`- 标签：${post.data.tags.join("、")}`);
	}
	if (post.data.description) {
		meta.push(`- 摘要：${post.data.description}`);
	}

	const cleanBody = cleanMarkdownForLlm(post.body ?? "");
	return `${headingLevel} ${post.data.title}\n\n${meta.join("\n")}\n\n${cleanBody}`;
}
