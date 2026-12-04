import type I18nKey from "./i18nKey";
import { zh_CN } from "./languages/zh_CN";

export type Translation = {
	[K in I18nKey]: string;
};

// 本站固定使用简体中文（siteConfig.lang = "zh_CN"），无需把 6 套语言包全部打进客户端 bundle
// （此前全量静态 import 会让每页额外加载 ~102 KB 的 translation.js）。
// 若日后切换 siteConfig.lang，直接把下方导入替换成对应语言文件即可。
const activeTranslation: Translation = zh_CN;

export function getTranslation(_lang: string): Translation {
	return activeTranslation;
}

export function i18n(key: I18nKey): string {
	return activeTranslation[key] ?? "";
}
