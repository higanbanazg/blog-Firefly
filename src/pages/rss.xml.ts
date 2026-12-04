import { loadRenderers } from "astro:container";
import { render } from "astro:content";
import { getContainerRenderer as getMDXRenderer } from "@astrojs/mdx/container-renderer";
import rss, { type RSSFeedItem } from "@astrojs/rss";
import I18nKey from "@i18n/i18nKey";
import { i18n } from "@i18n/translation";
import { getSortedPosts } from "@utils/content-utils";
import { url } from "@utils/url-utils";
import type { APIContext } from "astro";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import sanitizeHtml from "sanitize-html";
import { siteConfig } from "@/config";

function stripInvalidXmlChars(str: string): string {
	return str.replace(
		// biome-ignore lint/suspicious/noControlCharactersInRegex: https://www.w3.org/TR/xml/#charsets
		/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F-\x9F\uFDD0-\uFDEF\uFFFE\uFFFF]/g,
		"",
	);
}

function toAbsoluteUrl(value: string, site: string | URL): string {
	if (!value || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(value)) {
		return value;
	}
	try {
		return new URL(value, site).href;
	} catch {
		return value;
	}
}

export async function GET(context: APIContext): Promise<Response> {
	const blog = await getSortedPosts();
	const site = context.site ?? siteConfig.site_url;
	const renderers = await loadRenderers([getMDXRenderer()]);
	const container = await AstroContainer.create({ renderers });
	const feedItems: RSSFeedItem[] = [];
	for (const post of blog) {
		if (post.data.password) {
			feedItems.push({
				title: post.data.title,
				pubDate: post.data.published,
				description: post.data.description || "",
				link: url(`/posts/${post.id}/`),
				content: i18n(I18nKey.passwordProtectedRss),
			});
			continue;
		}
		const { Content } = await render(post);
		const rawContent = await container.renderToString(Content);
		const cleanedContent = stripInvalidXmlChars(rawContent);
		feedItems.push({
			title: post.data.title,
			pubDate: post.data.published,
			description: post.data.description || "",
			link: url(`/posts/${post.id}/`),
			content: sanitizeHtml(cleanedContent, {
				allowedTags: sanitizeHtml.defaults.allowedTags.concat(["img"]),
				transformTags: {
					img: (tagName, attribs) => ({
						tagName,
						attribs: {
							...attribs,
							...(attribs.src ? { src: toAbsoluteUrl(attribs.src, site) } : {}),
						},
					}),
					a: (tagName, attribs) => ({
						tagName,
						attribs: {
							...attribs,
							...(attribs.href
								? { href: toAbsoluteUrl(attribs.href, site) }
								: {}),
						},
					}),
				},
			}),
		});
	}
	// RSS 2.0 推荐 feed 自报家门。阅读器换源、W3C Feed Validator 校验、搜索引擎
	// 认领 feed 都读这一项；缺了它，同一份 feed 从不同地址抓到会被当成两份。
	// atom 命名空间必须一起声明，否则 atom: 前缀在 XML 里是未定义的。
	const feedUrl = new URL("rss.xml", site).href;

	return rss({
		title: siteConfig.title,
		// RSS 频道简介单独写在这里，不复用 siteConfig 的任何字段：
		//   subtitle 留空是刻意的 —— 补上会让首页标签页变成「title - subtitle」
		//   description 那句是写给搜索引擎和 OG 的，措辞和订阅列表要的不是一回事
		// 所以那两个都不动，只有阅读器订阅列表里显示这一句。
		description: "higanbana的记录留白",
		site,
		xmlns: { atom: "http://www.w3.org/2005/Atom" },
		customData: `<atom:link href="${feedUrl}" rel="self" type="application/rss+xml"/>
		<lastBuildDate>${new Date().toUTCString()}</lastBuildDate>`,
		items: feedItems,
	});
}
