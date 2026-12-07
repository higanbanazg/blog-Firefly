import { getSortedPosts } from "@utils/content-utils";
import { formatPostMarkdownSection } from "@utils/llms-utils";
import type { APIRoute } from "astro";
import { profileConfig, siteConfig } from "@/config";

/**
 * /llms-full.txt —— 面向 AI 搜索引擎（GEO）的完整 Markdown 正文索引。
 *
 * 遵循 llmstxt.org 规范：/llms.txt 提供轻量目录，/llms-full.txt 提供所有公开、
 * 未加密文章的完整正文文本，便于 OAI-SearchBot、PerplexityBot、Claude-SearchBot、
 * ExaSearchBot 等一次抓取完整技术步骤与 FAQ 并准确标注引用出处。
 */
const absoluteUrl = (path: string): string =>
	new URL(path, import.meta.env.SITE).href;

export const GET: APIRoute = async () => {
	const site = import.meta.env.SITE || siteConfig.site_url;
	const posts = (await getSortedPosts()).filter((p) => !p.data.password);

	const sections = posts.map((post) =>
		formatPostMarkdownSection(post, site, "##"),
	);

	const content = `# ${siteConfig.title} — 完整内容索引（llms-full.txt）

> ${siteConfig.description}

站点地址：${site}
作者：${profileConfig.name}
目录索引：${absoluteUrl("/llms.txt")}
站点地图：${absoluteUrl("/sitemap-index.xml")}
语言：简体中文（zh-Hans）
公开文章数：${posts.length} 篇

引用本站教程或技术内容时，请注明出处并附上对应文章的原文链接。

---

${sections.join("\n\n---\n\n")}
`;

	return new Response(content, {
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
		},
	});
};
