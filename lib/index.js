import { chmod, mkdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import z from "@deepseek-ai/schemastery";
import { BUNDLED_SKILL_RANK } from "@deepseek-ai/dsh-skill";
import { defineTool } from "@deepseek-ai/dsh-tools";

//#region node_modules/@data-ai-platform/dsh-plugin-sdk/src/activity.js
function createActivity(now = Date.now) {
	const leases = /* @__PURE__ */ new Map();
	let requests = 0;
	function hold(id, ms) {
		if (!id || !Number.isFinite(ms) || ms <= 0) throw new Error("Invalid lease");
		leases.set(id, now() + ms);
	}
	function busy() {
		const time = now();
		for (const [id, until] of leases) if (until <= time) leases.delete(id);
		return requests > 0 || leases.size > 0;
	}
	async function during(fn) {
		requests++;
		try {
			return await fn();
		} finally {
			requests--;
		}
	}
	return {
		busy,
		during,
		hold,
		release: (id) => leases.delete(id)
	};
}

//#endregion
//#region node_modules/@data-ai-platform/dsh-plugin-sdk/src/maintenance.js
const version = (v) => typeof v === "string" && /^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(v);
const shared = Symbol.for("dsh.analysis.maintenance.v1");
const guards = globalThis[shared] ??= /* @__PURE__ */ new Set();
function guardUpdates(busy) {
	guards.add(busy);
	return () => {
		guards.delete(busy);
	};
}
function maintenance(name$1, root = process.env.DSH_HOME || join(homedir(), ".dsh")) {
	const dir = join(root, name$1), path = join(dir, "updates.json");
	let chain = Promise.resolve();
	let notes, expires = 0;
	const read = async () => {
		try {
			const saved = JSON.parse(await readFile(path, "utf8"));
			if (!saved || typeof saved !== "object" || Array.isArray(saved)) return { install: false };
			return saved;
		} catch (error) {
			return error.code === "ENOENT" ? {} : { install: false };
		}
	};
	async function save(patch) {
		const prefs = await read();
		for (const key of ["check", "install"]) if (typeof patch[key] === "boolean") prefs[key] = patch[key];
		if (version(patch.seen)) prefs.seen = patch.seen;
		if (version(patch.later)) {
			prefs.later = patch.later;
			prefs.until = Date.now() + 72 * 36e5;
		}
		if (version(patch.dismiss)) prefs.dismiss = patch.dismiss;
		if (version(patch.retry)) {
			prefs.retry = patch.retry;
			prefs.failures = patch.clear ? 0 : Math.min(4, (prefs.failures || 0) + 1);
			prefs.after = patch.clear ? 0 : Date.now() + [
				0,
				15,
				60,
				360,
				1440
			][prefs.failures] * 6e4;
		}
		if (prefs.check === false) prefs.install = false;
		await mkdir(dir, {
			recursive: true,
			mode: 448
		});
		const tmp = path + "." + randomUUID();
		await writeFile(tmp, JSON.stringify(prefs), { mode: 384 });
		await rename(tmp, path);
	}
	return async (input) => {
		if (input.notes === true) {
			if (!notes || Date.now() >= expires) {
				expires = Date.now() + 36e5;
				notes = fetch("https://raw.githubusercontent.com/data-ai-platform/" + name$1 + "/main/release-notes.json", {
					redirect: "error",
					signal: AbortSignal.timeout(5e3)
				}).then(async (r) => {
					if (!r.ok) return [];
					const text = await r.text();
					if (text.length > 128e3) return [];
					const list = JSON.parse(text);
					return Array.isArray(list) ? list.slice(0, 20) : [];
				}).catch(() => []);
			}
			return { notes: await notes };
		}
		if (input.patch) {
			const task = chain.then(() => save(input.patch));
			chain = task.catch(() => {});
			await task;
		}
		await chain;
		return {
			prefs: await read(),
			busy: [...guards].some((fn) => fn())
		};
	};
}

//#endregion
//#region src/fragment.ts
/**
* Axirow插件的共享契约层：Node 端、浏览器端、测试三方共用的纯函数。
* 本插件只负责把数据报告结论生成 HTML。
* 这里不 import 任何 Node 内置模块，保证浏览器沙箱可直接打包。
*/
/**
* 环境域名：默认生产域名 https://axirow.ai，构建时可通过 DOMERY_BASE_URL 注入（tsdown define）。
*/
const DOMERY_BASE_URL = "https://axirow.ai".replace(/\/+$/, "");
const DSH_PLUGIN_NAME = "dsh-ai-data-dashboard";
/** 给登录/取 token 页面 URL 带上发起插件名。 */
function withDshPluginName(url) {
	try {
		const parsed = new URL(url);
		parsed.searchParams.set("dsh-plugin-name", DSH_PLUGIN_NAME);
		return parsed.toString();
	} catch {
		return url;
	}
}
const TOKEN_PAGE_URL = withDshPluginName(`${DOMERY_BASE_URL}/skills-token`);
const PLATFORM_URL_PREFIX = `${DOMERY_BASE_URL}/ai-chat?conversation=`;
const AUTH_KEYWORDS = [
	"unauthorized",
	"unauthenticated",
	"forbidden",
	"token",
	"expired",
	"access_token",
	"未授权",
	"未登录",
	"鉴权",
	"登录已过期",
	"无权限",
	"权限不足"
];
const AUTH_SERVICE_DOWN_KEYWORDS = [
	"鉴权服务",
	"鉴权不可用",
	"auth service",
	"auth_service",
	"暂时不可用",
	"服务不可用",
	"unavailable",
	"try again later"
];
const SSL_KEYWORDS = [
	"ssl",
	"certificate",
	"cert_",
	"tls",
	"self signed",
	"self-signed",
	"unable to get local issuer",
	"证书",
	"ssl_verify"
];
function asRecord$1(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function asArray$1(value) {
	return Array.isArray(value) ? value : [];
}
function asString$1(value) {
	if (typeof value === "string") return value.trim();
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return "";
}
function firstString$1(obj, keys) {
	for (const key of keys) {
		const value = asString$1(obj[key]);
		if (value) return value;
	}
	return "";
}
function firstArray(obj, keys) {
	for (const key of keys) if (Array.isArray(obj[key])) return obj[key];
	return [];
}
function normalizeWorkspaceFiles(raw) {
	const root = asRecord$1(raw);
	const data = root.data ?? root;
	const files = [];
	const walk = (entries, prefix) => {
		for (const entry of entries) {
			const node = asRecord$1(entry);
			const name$1 = firstString$1(node, [
				"name",
				"fileName",
				"filename",
				"title"
			]);
			const children = firstArray(node, [
				"children",
				"files",
				"nodes",
				"items"
			]);
			const type = asString$1(node.type).toLowerCase();
			const path = prefix && name$1 ? `${prefix}/${name$1}` : name$1;
			if (type === "folder" || type === "directory" || children.length > 0 && type !== "file") {
				walk(children, path);
				continue;
			}
			const fileUrl = firstString$1(node, [
				"fileUrl",
				"file_url",
				"url",
				"downloadUrl",
				"download_url"
			]);
			if (name$1 || fileUrl) files.push({
				path: path || name$1,
				name: name$1 || "未命名文件",
				fileUrl
			});
		}
	};
	if (Array.isArray(data)) walk(data, "");
	else walk(firstArray(asRecord$1(data), [
		"files",
		"tree",
		"children",
		"list"
	]), "");
	return files;
}
function conversationIdFrom(result) {
	const root = asRecord$1(result);
	const data = asRecord$1(root.data ?? root);
	const conversation = asRecord$1(data.conversation ?? root.conversation);
	return firstString$1(root, [
		"conversation_id",
		"conversationId",
		"id"
	]) || firstString$1(data, [
		"conversation_id",
		"conversationId",
		"id",
		"conversation_uuid"
	]) || firstString$1(conversation, [
		"conversation_id",
		"conversationId",
		"id"
	]);
}
function messageIdFrom(result) {
	const root = asRecord$1(result);
	const data = asRecord$1(root.data ?? root);
	return firstString$1(root, ["message_id", "messageId"]) || firstString$1(data, ["message_id", "messageId"]);
}
function messageTypeOf(root) {
	return asString$1(root.message_type ?? root.messageType ?? root.role).toLowerCase();
}
function messageIdOf(root) {
	return firstString$1(root, [
		"message_id",
		"messageId",
		"id"
	]);
}
/** Axirow消息 status：0=完成，1=处理中，其他值（含缺失）一律视为Axirow错误。 */
function normalizedMessageStatus(message) {
	const value = message.status;
	if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
	if (typeof value === "string") return value.trim();
	return "";
}
function messageTextOf(message) {
	return firstString$1(message, [
		"content",
		"text",
		"answer",
		"summary"
	]);
}
function selectedMessage(result, expectedMessageId) {
	const messages = asArray$1(asRecord$1(asRecord$1(result).data).messages ?? asRecord$1(result).data).map(asRecord$1);
	if (expectedMessageId) return messages.find((message) => messageIdOf(message) === expectedMessageId);
	if (!messages.some((message) => messageTypeOf(message) !== "")) return messages.at(-1);
	let lastUser = -1;
	for (let index = messages.length - 1; index >= 0; index -= 1) if (messageTypeOf(messages[index]) === "user") {
		lastUser = index;
		break;
	}
	let targetIndex = -1;
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const type = messageTypeOf(messages[index]);
		if (type !== "system" && type !== "assistant") continue;
		if (lastUser >= 0 && index < lastUser) break;
		targetIndex = index;
		break;
	}
	if (targetIndex < 0) {
		if (lastUser >= 0) return void 0;
		for (let index = messages.length - 1; index >= 0; index -= 1) {
			const type = messageTypeOf(messages[index]);
			if (type === "system" || type === "assistant") {
				targetIndex = index;
				break;
			}
		}
	}
	return targetIndex < 0 ? void 0 : messages[targetIndex];
}
/**
* 判断轮询目标消息的状态：
* - status=0：生成完成，返回结论内容；
* - status=1：仍在处理；
* - 其他 status 或缺失：Axirow报错，保留Axirow返回的错误信息供上层立即结束轮询。
*/
function pollMessageState(result, expectedMessageId) {
	const message = selectedMessage(result, expectedMessageId);
	if (!message) return void 0;
	const messageId = messageIdOf(message);
	const status = normalizedMessageStatus(message);
	if (status === "0") return {
		state: "complete",
		content: messageTextOf(message),
		messageId
	};
	if (status === "1") return {
		state: "pending",
		status,
		content: messageTextOf(message),
		messageId
	};
	return {
		state: "error",
		status,
		message: firstString$1(message, [
			"error_msg",
			"errorMsg",
			"error",
			"message",
			"message_en",
			"detail"
		]) || messageTextOf(message),
		messageId
	};
}
function basenameOfPath(path) {
	const segments = path.trim().replace(/[?#].*$/u, "").split(/[\\/]/u);
	return segments[segments.length - 1] ?? "";
}
const HTML_EXTENSIONS = [".html", ".htm"];
function artifactExtensionOf(name$1) {
	const base = basenameOfPath(name$1).toLowerCase();
	const index = base.lastIndexOf(".");
	return index < 0 ? "" : base.slice(index);
}
function fileHasHtmlExtension(file) {
	return [file.name, file.path].some((name$1) => {
		const extension = artifactExtensionOf(name$1);
		return extension !== "" && HTML_EXTENSIONS.includes(extension);
	});
}
function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
/**
* 在会话产物里找 HTML：优先选文件名出现在结论里的那个，
* 多个候选时取结论里最后出现的文件；只有一个候选时直接使用。
*/
function selectArtifactFile(files, conclusion) {
	const haystack = conclusion.toLowerCase();
	const candidates = files.filter(fileHasHtmlExtension);
	if (candidates.length === 0) return void 0;
	const namedCandidates = candidates.flatMap((file, index) => {
		return [...new Set([file.name, basenameOfPath(file.path)].filter((name$1) => name$1 !== "").map((name$1) => name$1.toLowerCase()))].map((name$1) => ({
			name: name$1,
			file,
			index
		}));
	});
	if (namedCandidates.length > 0) {
		namedCandidates.sort((a, b) => b.name.length - a.name.length || a.index - b.index);
		const uniqueNames = [...new Map(namedCandidates.map((entry) => [entry.name, entry])).values()];
		const pattern = uniqueNames.map((entry) => escapeRegExp(entry.name)).join("|");
		const regex = new RegExp(pattern, "g");
		let match;
		let found;
		while ((match = regex.exec(haystack)) !== null) {
			const entry = uniqueNames.find((candidate) => candidate.name === match?.[0]);
			if (entry && (!found || match.index >= found.foundAt)) found = {
				file: entry.file,
				index: entry.index,
				foundAt: match.index
			};
		}
		if (found) return {
			file: found.file,
			matchedInConclusion: true
		};
	}
	if (candidates.length === 1) return {
		file: candidates[0],
		matchedInConclusion: false
	};
}
function classifyMessage(message) {
	const lower = message.toLowerCase();
	if (AUTH_SERVICE_DOWN_KEYWORDS.some((k) => lower.includes(k))) return "auth-service";
	if (AUTH_KEYWORDS.some((k) => lower.includes(k))) return "auth";
	return "business";
}
function sslFromReason(reason) {
	const lower = reason.toLowerCase();
	return SSL_KEYWORDS.some((k) => lower.includes(k));
}
function platformUrl(prefix, conversationId) {
	return conversationId ? `${prefix}${encodeURIComponent(conversationId)}` : prefix;
}
function isHtmlArtifactType(value) {
	return value === "html";
}
function domeryMetaFrom(meta$1) {
	const root = asRecord$1(meta$1);
	const kind = asString$1(root.kind);
	if (kind === "domery-token") return {
		kind,
		tokenFile: asString$1(root.tokenFile),
		hasToken: root.hasToken === true
	};
	if (kind === "domery-oauth") return {
		kind,
		status: [
			"pending",
			"authorized",
			"failed",
			"expired",
			"none"
		].includes(root.status) ? root.status : "none",
		authorizeUrl: asString$1(root.authorizeUrl),
		message: asString$1(root.message),
		detail: asString$1(root.detail),
		source: asString$1(root.source)
	};
	if (kind === "domery-artifact-request") {
		if (!isHtmlArtifactType(root.artifactType)) return void 0;
		return {
			kind,
			artifactType: "html",
			conversationId: asString$1(root.conversationId),
			messageId: asString$1(root.messageId),
			platformUrl: asString$1(root.platformUrl),
			followup: root.followup === true
		};
	}
	if (kind === "domery-artifact") {
		if (!isHtmlArtifactType(root.artifactType)) return void 0;
		return {
			kind,
			artifactType: "html",
			fileName: asString$1(root.fileName),
			sourcePath: asString$1(root.sourcePath),
			conversationId: asString$1(root.conversationId),
			platformUrl: asString$1(root.platformUrl),
			message: asString$1(root.message),
			source: asString$1(root.source)
		};
	}
	if (kind === "domery-poll") return {
		kind,
		conversationId: asString$1(root.conversationId),
		platformUrl: asString$1(root.platformUrl),
		status: [
			"complete",
			"pending",
			"timeout",
			"error"
		].includes(root.status) ? root.status : "error",
		content: asString$1(root.content),
		attempts: typeof root.attempts === "number" ? root.attempts : 0,
		waitedMs: typeof root.waitedMs === "number" ? root.waitedMs : 0,
		message: asString$1(root.message)
	};
	if (kind === "domery-error") return {
		kind,
		tool: asString$1(root.tool),
		message: asString$1(root.message),
		errorKind: asString$1(root.errorKind),
		tokenPageUrl: asString$1(root.tokenPageUrl)
	};
}

//#endregion
//#region src/activity.ts
function reportActivity(maxWaitMs, now = Date.now) {
	const activity = createActivity(now);
	const ttl = Math.max(6e4, maxWaitMs + 6e4);
	const key = (id, message = "") => JSON.stringify([id, message]);
	const latest = /* @__PURE__ */ new Map();
	const artifact = (id) => "artifact:" + id;
	async function run(step, args, work, signal) {
		return activity.during(async () => {
			const id = args.conversation_id?.trim() ?? "";
			const message = args.message_id?.trim();
			for (const [conversation, record] of latest) if (record.expires <= now()) latest.delete(conversation);
			const job = message ? key(id, message) : latest.get(id)?.job ?? key(id);
			let pending = false;
			try {
				const value = await work();
				const meta$1 = domeryMetaFrom(value.payload);
				if (step === "generate" && meta$1?.kind === "domery-artifact-request") {
					const generated = key(meta$1.conversationId, meta$1.messageId);
					activity.hold(generated, ttl);
					latest.set(meta$1.conversationId, {
						job: generated,
						expires: now() + ttl
					});
				} else if (step === "poll" && meta$1?.kind === "domery-poll") {
					pending = !signal?.aborted && (meta$1.status === "pending" || meta$1.status === "timeout");
					if (pending) {
						activity.hold(job, ttl);
						if (latest.get(id)?.job === job) latest.set(id, {
							job,
							expires: now() + ttl
						});
					}
					if (meta$1.status === "complete") activity.hold(artifact(id), 6e4);
				}
				return value;
			} finally {
				if (step === "poll" && !pending) {
					activity.release(job);
					if (latest.get(id)?.job === job) latest.delete(id);
				}
				if (step === "artifact") activity.release(artifact(id));
			}
		});
	}
	return {
		busy: activity.busy,
		during: activity.during,
		run
	};
}

//#endregion
//#region src/config.ts
const API_URL = `${DOMERY_BASE_URL}/external/abi_shakespeare/openapi/open/skills`;
const FILE_UPLOAD_URL = `${DOMERY_BASE_URL}/external/abi_shakespeare/openapi/open/file_upload`;
const OAUTH_AUTHORIZE_URL = `${DOMERY_BASE_URL}/connect/authorize`;
const OAUTH_TOKEN_URL = `${DOMERY_BASE_URL}/external/abi_shakespeare/oauth/token`;
/** 插件配置：profile / 补丁层可覆盖，凭据本身只落在 tokenFile。 */
const Config = z.object({
	apiUrl: z.string().default(API_URL),
	fileUploadUrl: z.string().default(FILE_UPLOAD_URL),
	oauthAuthorizeUrl: z.string().default(OAUTH_AUTHORIZE_URL),
	oauthTokenUrl: z.string().default(OAUTH_TOKEN_URL),
	oauthClientId: z.string().default("deepseek-harness"),
	oauthScope: z.string().default("skills"),
	oauthRedirectUri: z.string().default(""),
	tokenPageUrl: z.string().default(TOKEN_PAGE_URL),
	platformUrlPrefix: z.string().default(PLATFORM_URL_PREFIX),
	tokenFile: z.string().default("~/.dsh/ai-dashboard/token"),
	sharedTokenFile: z.string().default("~/.dsh/ai-shared/token"),
	tokenFallbackFiles: z.array(z.string()).default(["~/.dsh/ai-html-dashboard/token", "~/.dsh/ai-visual-data-report/token"]),
	pollIntervalMs: z.number().default(5e3),
	maxWaitMs: z.number().default(18e5),
	requestTimeoutMs: z.number().default(3e4),
	datasourceRegisterTimeoutMs: z.number().default(18e4),
	uploadTimeoutMs: z.number().default(12e4)
});

//#endregion
//#region src/fetch-retry.ts
/** 通用接口请求重试：网络异常与临时性 HTTP 状态最多重试 3 次。 */
const FETCH_MAX_RETRIES = 3;
const FETCH_RETRY_BASE_DELAY_MS = 100;
function isRetryableHttpStatus(status) {
	return status === 408 || status === 425 || status === 429 || status >= 500;
}
function isNonRetryableFetchError(error) {
	const message = error instanceof Error ? error.message : String(error);
	return /self[- ]signed certificate|certificate|SSL|TLS/i.test(message);
}
function wait(ms, signal) {
	return new Promise((resolve$1, reject) => {
		if (signal?.aborted) {
			reject(signal.reason ?? /* @__PURE__ */ new Error("Aborted"));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve$1();
		}, ms);
		const onAbort = () => {
			clearTimeout(timer);
			reject(signal?.reason ?? /* @__PURE__ */ new Error("Aborted"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}
async function fetchWithRetry(input, init, options = {}) {
	const retries = Math.max(0, Math.trunc(options.retries ?? FETCH_MAX_RETRIES));
	const delayMs = Math.max(0, options.delayMs ?? FETCH_RETRY_BASE_DELAY_MS);
	const fetchImpl = options.fetchImpl ?? fetch;
	const signal = init?.signal;
	let lastError;
	for (let attempt = 0; attempt <= retries; attempt += 1) {
		if (signal?.aborted) throw signal.reason ?? /* @__PURE__ */ new Error("Aborted");
		try {
			const response = await fetchImpl(input, init);
			if (!isRetryableHttpStatus(response.status) || attempt === retries) return response;
			try {
				await response.body?.cancel();
			} catch {}
		} catch (error) {
			if (signal?.aborted) throw signal.reason ?? error;
			if (isNonRetryableFetchError(error)) throw error;
			lastError = error;
			if (attempt === retries) {
				const detail = error instanceof Error ? error.message : String(error);
				throw new Error(`请求失败（已重试 ${retries} 次）：${detail}`);
			}
		}
		await wait(delayMs * 2 ** attempt, signal);
	}
	throw lastError instanceof Error ? lastError : /* @__PURE__ */ new Error("请求失败");
}

//#endregion
//#region src/api.ts
/** Axirow OpenAPI 客户端：单 endpoint POST + action/params，fetch 可注入便于测试。 */
var DomeryApiError = class extends Error {
	kind;
	httpStatus;
	traceId;
	constructor(kind, message, httpStatus, traceId) {
		super(message);
		this.name = "DomeryApiError";
		this.kind = kind;
		this.httpStatus = httpStatus;
		this.traceId = traceId;
	}
};
/** Axirow action=new 的调用方标识：本插件包名。 */
const DASHBOARD_CALLER = "dsh-ai-data-dashboard";
/** action=new 固定使用的模型参数与调用方信息。 */
const NEW_CONVERSATION_FIXED_PARAMS = {
	model_id: "20210",
	thinking_enabled: false,
	caller_type: "dsh",
	caller: DASHBOARD_CALLER
};
function rawRowsOf(data) {
	if (Array.isArray(data)) return data;
	if (data === null || typeof data !== "object") return [];
	const record = data;
	for (const key of [
		"list",
		"records",
		"rows",
		"repos",
		"repoList",
		"repo_list",
		"items"
	]) if (Array.isArray(record[key])) return record[key];
	return [];
}
function withRepoGroup(result, group) {
	const rows = rawRowsOf(result.data);
	if (rows.length === 0) return result;
	const tagged = rows.map((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry) ? {
		...entry,
		repoGroup: group
	} : entry);
	if (Array.isArray(result.data)) return {
		...result,
		data: tagged
	};
	return {
		...result,
		data: {
			...result.data,
			list: tagged
		}
	};
}
function rowKeyOf(entry) {
	if (entry === null || typeof entry !== "object") return String(entry ?? "");
	const row = entry;
	for (const key of [
		"id",
		"repoId",
		"repo_id",
		"name",
		"repoName",
		"repo_name"
	]) {
		const value = row[key];
		if (typeof value === "string" && value.trim()) return value.trim();
		if (typeof value === "number" && Number.isFinite(value)) return String(value);
	}
	return JSON.stringify(entry);
}
function pageNumber(value, fallback, max = 500) {
	const number = typeof value === "number" ? value : Number(value);
	if (!Number.isFinite(number)) return fallback;
	return Math.min(Math.max(Math.trunc(number), 1), max);
}
function makeDomeryApi(config, fetchImpl = fetch, outerSignal) {
	async function post(url, init, timeoutMs) {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(/* @__PURE__ */ new Error("request timeout")), timeoutMs);
		const onOuterAbort = () => controller.abort(outerSignal?.reason);
		if (outerSignal?.aborted) controller.abort(outerSignal.reason);
		else outerSignal?.addEventListener("abort", onOuterAbort, { once: true });
		try {
			const response = await fetchWithRetry(url, {
				...init,
				signal: controller.signal
			}, { fetchImpl });
			let body = "";
			try {
				body = typeof response.text === "function" ? await response.text() : JSON.stringify(await response.json());
			} catch {
				body = "";
			}
			if (!response.ok) {
				const detail = `HTTP ${response.status}${body ? `; body=${body.slice(0, 500)}` : ""}` + (isRetryableHttpStatus(response.status) ? `（已自动重试 ${FETCH_MAX_RETRIES} 次）` : "");
				throw new DomeryApiError(response.status === 401 || response.status === 403 ? "auth" : classifyMessage(body) === "auth" ? "auth" : "business", detail, response.status);
			}
			let result;
			try {
				result = JSON.parse(body);
			} catch {
				throw new DomeryApiError("business", `响应不是合法 JSON：${body.slice(0, 200)}`);
			}
			const code = result.code;
			const traceId = typeof result.traceId === "string" ? result.traceId : typeof result.trace_id === "string" ? result.trace_id : response.headers.get("trace_id") ?? void 0;
			if (typeof code === "number" && code !== 0) {
				const message = String(result.message ?? result.msg ?? "");
				throw new DomeryApiError(classifyMessage(message), `code=${code}, message=${message}${traceId ? `, traceId=${traceId}` : ""}`, void 0, traceId);
			}
			return result;
		} catch (error) {
			if (error instanceof DomeryApiError) throw error;
			const reason = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
			if (sslFromReason(reason)) throw new DomeryApiError("ssl", reason);
			if (controller.signal.aborted && !outerSignal?.aborted) throw new DomeryApiError("timeout", reason);
			throw new DomeryApiError("network", reason);
		} finally {
			clearTimeout(timeout);
			outerSignal?.removeEventListener("abort", onOuterAbort);
		}
	}
	function requestWithTimeout(action, params, timeoutMs) {
		return post(config.apiUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${config.token}`
			},
			body: JSON.stringify({
				action,
				params
			})
		}, timeoutMs);
	}
	function request(action, params) {
		return requestWithTimeout(action, params, config.timeoutMs);
	}
	function uploadEndpoint() {
		const configured = config.fileUploadUrl?.trim();
		if (configured) return configured;
		try {
			const url = new URL(config.apiUrl);
			url.pathname = url.pathname.replace(/\/skills\/?$/, "/file_upload");
			return url.href;
		} catch {
			return `${config.apiUrl.replace(/\/+$/, "")}/file_upload`;
		}
	}
	function uploadFile(file, params = {}) {
		const form = new FormData();
		form.append("file", new Blob([new Uint8Array(file.bytes)], { type: file.contentType ?? "application/octet-stream" }), file.fileName);
		if (params.repoId) form.append("repoId", params.repoId);
		if (params.name) form.append("name", params.name);
		if (params.description) form.append("description", params.description);
		return post(uploadEndpoint(), {
			method: "POST",
			headers: { Authorization: `Bearer ${config.token}` },
			body: form
		}, config.uploadTimeoutMs ?? Math.max(config.timeoutMs, 12e4));
	}
	return {
		newConversation: (params) => request("new", {
			...params,
			...NEW_CONVERSATION_FIXED_PARAMS
		}),
		listMessages: (conversationId) => request("list", {
			conversation_id: conversationId,
			only_summary: true
		}),
		workspaceFiles: (conversationId) => request("workspace_files", { conversation_id: conversationId }),
		executeDashboardSql: (params) => request("execute_dashboard_sql", params),
		semanticRepoList: async (params = {}) => {
			const requestedType = typeof params.repoType === "string" && params.repoType.trim() ? params.repoType.trim() : "all";
			if (requestedType !== "all") return withRepoGroup(await request("semantic_repo_list", params), requestedType);
			const categories = ["user", "install"];
			const settled = await Promise.allSettled(categories.map((repoType) => request("semantic_repo_list", {
				...params,
				repoType,
				pageNo: 1,
				pageSize: 500
			})));
			const merged = [];
			const seen = /* @__PURE__ */ new Set();
			for (let index = 0; index < settled.length; index += 1) {
				const outcome = settled[index];
				if (outcome.status !== "fulfilled") continue;
				for (const entry of rawRowsOf(outcome.value.data)) {
					const key = rowKeyOf(entry);
					if (!key || seen.has(key)) continue;
					seen.add(key);
					merged.push(entry !== null && typeof entry === "object" && !Array.isArray(entry) ? {
						...entry,
						repoGroup: categories[index]
					} : entry);
				}
			}
			const failures = settled.filter((outcome) => outcome.status === "rejected");
			if (merged.length === 0 && failures.length === categories.length) throw failures[0].reason;
			const pageNo = pageNumber(params.pageNo, 1, 1e4);
			const pageSize = pageNumber(params.pageSize, 100, 500);
			const start = (pageNo - 1) * pageSize;
			return {
				code: 0,
				message: "success",
				data: {
					list: merged.slice(start, start + pageSize),
					total: merged.length,
					page: pageNo,
					page_size: pageSize,
					mergedFrom: categories
				}
			};
		},
		semanticRepoDetail: (repoId) => request("semantic_repo_detail", { repoId }),
		semanticRepoCreate: (params) => request("semantic_repo_create", params),
		semanticRepoUpdate: (params) => request("semantic_repo_update", params),
		semanticRepoDelete: (repoId) => request("semantic_repo_delete", { repoId }),
		repoRecommendQueries: (params) => request("repo_recommend_queries", params),
		dataConnectionEngines: () => request("data_connection_engines", {}),
		dataConnectionList: (keyword = "") => request("data_connection_list", keyword ? { keyword } : {}),
		dataConnectionDetail: (connectionId) => request("data_connection_detail", { connectionId: numericConnectionId(connectionId) }),
		dataConnectionCreate: (params) => request("data_connection_create", params),
		dataConnectionUpdate: (params) => request("data_connection_update", {
			...params,
			...params.connectionId !== void 0 ? { connectionId: numericConnectionId(params.connectionId) } : {}
		}),
		dataConnectionDelete: (connectionId) => request("data_connection_delete", { connectionId: numericConnectionId(connectionId) }),
		dataConnectionVerify: (params) => request("data_connection_verify", {
			...params,
			...params.connectionId !== void 0 ? { connectionId: numericConnectionId(params.connectionId) } : {}
		}),
		dataDatabaseList: (params) => request("data_database_list", {
			...params,
			...params.connectionId !== void 0 ? { connectionId: numericConnectionId(params.connectionId) } : {}
		}),
		dataTableList: (params) => request("data_table_list", {
			...params,
			...params.connectionId !== void 0 ? { connectionId: numericConnectionId(params.connectionId) } : {}
		}),
		knowledgeRepoList: () => request("repo_list", { need_item_detail: true }),
		datasourceRegister: (params) => requestWithTimeout("datasource_register", params, config.datasourceRegisterTimeoutMs ?? Math.max(config.timeoutMs, 18e4)),
		uploadFile,
		verifyToken: () => request("semantic_repo_list", {
			pageNo: 1,
			pageSize: 1
		})
	};
}
function numericConnectionId(value) {
	if (typeof value === "number" && Number.isSafeInteger(value)) return value;
	const text = typeof value === "string" ? value.trim() : String(value ?? "");
	if (/^-?\d+$/.test(text)) {
		const number = Number(text);
		if (Number.isSafeInteger(number)) return number;
	}
	return text;
}

//#endregion
//#region src/account.ts
/**
* Axirow token 校验：启动与插件页状态检查共用同一份校验逻辑。
* 只判断 token 是否还能调通Axirow，不保存状态、不注册 UI。
*/
/**
* 用一个轻量的只读接口确认 token 仍然可用。
* 鉴权失败会抛 DomeryApiError('auth')，网络问题抛 network/timeout/ssl，
* 由调用方决定如何展示（见 oauth.ts 的 status()）。
*/
function createDomeryTokenVerifier(config) {
	return async (token) => {
		await makeDomeryApi({
			apiUrl: config.apiUrl,
			token,
			timeoutMs: config.requestTimeoutMs
		}).verifyToken();
	};
}

//#endregion
//#region src/token-store.ts
function expandHome$2(path) {
	if (path === "~") return homedir();
	if (path.startsWith("~/")) return join(homedir(), path.slice(2));
	return resolve(path);
}
async function readTokenFile(path) {
	try {
		return (await readFile(expandHome$2(path), "utf8")).trim();
	} catch {
		return "";
	}
}
async function writeTokenFile(path, token) {
	const file = expandHome$2(path);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, token, {
		encoding: "utf8",
		mode: 384
	});
	await chmod(file, 384).catch(() => void 0);
}
function tokenFileEntries(config) {
	const sharedRaw = config.sharedTokenFile?.trim();
	const sharedFile = sharedRaw ? expandHome$2(sharedRaw) : void 0;
	const primaryFile = expandHome$2(config.tokenFile);
	const entries = [];
	const seen = /* @__PURE__ */ new Set();
	const push = (file, primary, shared$1) => {
		if (seen.has(file)) return;
		seen.add(file);
		entries.push({
			file,
			primary,
			shared: shared$1
		});
	};
	if (sharedFile) push(sharedFile, sharedFile === primaryFile, true);
	push(primaryFile, true, sharedFile === primaryFile);
	for (const raw of config.tokenFallbackFiles ?? []) {
		const trimmed = raw.trim();
		if (trimmed) push(expandHome$2(trimmed), false, false);
	}
	return entries;
}
/**
* 所有候选 token 按最近写入时间排序，共享 token / 本插件 token / 其它插件 token 都参与。
* 旧版本多个插件各存一份 token，重新登录可能让旧 token 失效；按最近写入优先可以
* 让升级后的插件自动采用最新登录结果，并在鉴权失败时继续尝试下一个候选。
*/
async function readTokenCandidates(config) {
	const infos = [];
	for (const entry of tokenFileEntries(config)) {
		const token = await readTokenFile(entry.file);
		if (!token) continue;
		const info = await stat(entry.file).catch(() => void 0);
		infos.push({
			token,
			file: entry.file,
			primary: entry.primary,
			shared: entry.shared,
			mtime: info?.mtimeMs ?? 0
		});
	}
	infos.sort((a, b) => b.mtime - a.mtime || Number(b.shared) - Number(a.shared) || Number(b.primary) - Number(a.primary));
	const seenTokens = /* @__PURE__ */ new Set();
	const candidates = [];
	for (const info of infos) {
		if (seenTokens.has(info.token)) continue;
		seenTokens.add(info.token);
		candidates.push({
			token: info.token,
			file: info.file,
			primary: info.primary,
			shared: info.shared
		});
	}
	return candidates;
}
/** 当前最应该使用的 token：最近的共享 token，或迁移场景下最近写入的旧 token。 */
async function readBestToken(config) {
	return (await readTokenCandidates(config))[0]?.token ?? "";
}
/** 把同一份 token 同步写入共享文件、本插件 token 文件以及其他插件 token 文件。 */
async function saveToken(config, token) {
	const trimmed = token.trim();
	if (!trimmed) return;
	await Promise.allSettled(tokenFileEntries(config).map((entry) => writeTokenFile(entry.file, trimmed)));
}

//#endregion
//#region src/oauth.ts
/** Axirow授权（授权码 + PKCE）登录流程。 */
const DEFAULT_CALLBACK_PATH = "/ai-dashboard/oauth/callback";
const ATTEMPT_TTL_MS = 600 * 1e3;
const LOGIN_WAIT_MS = 5 * 1e3;
/** token 服务端校验结果缓存时长：启动一次、插件页打开一次即可，不必每次轮询都打接口。 */
const VERIFY_TTL_MS = 60 * 1e3;
const PAGE_TEXT = {
	zh: {
		invalidRequestTitle: "授权请求无效",
		invalidRequestMessage: "请返回 DSH 重新发起授权。",
		callbackNotFoundTitle: "未找到授权回调",
		callbackNotFoundMessage: "请返回 DSH 重新发起授权。",
		expiredTitle: "授权请求已失效",
		expiredMessage: "可能是 DSH 重启过，或已经在 DSH 里重新发起了授权。请返回 DSH 重新点击登录。",
		incompleteTitle: "授权未完成",
		incompleteMessage: "授权被拒绝或失败，请返回 DSH 重新发起授权。",
		missingCodeTitle: "授权请求无效",
		missingCodeMessage: "回调缺少 code，请返回 DSH 重新发起授权。",
		successTitle: "授权成功",
		successMessage: "可以关闭此页面，并返回 DSH 继续使用。",
		failedTitle: "授权失败",
		failedMessage: (reason) => `授权失败，请返回 DSH 重试：${reason}`,
		returnLink: "返回 DSH 客户端",
		returnWebLink: "或在新标签页打开 DSH Web"
	},
	en: {
		invalidRequestTitle: "Invalid authorization request",
		invalidRequestMessage: "Return to DSH and start the authorization again.",
		callbackNotFoundTitle: "Authorization callback not found",
		callbackNotFoundMessage: "Return to DSH and start the authorization again.",
		expiredTitle: "Authorization request expired",
		expiredMessage: "DSH may have restarted, or a newer authorization was started. Return to DSH and start the authorization again.",
		incompleteTitle: "Authorization not completed",
		incompleteMessage: "Authorization was denied or failed. Return to DSH and start again.",
		missingCodeTitle: "Invalid authorization request",
		missingCodeMessage: "The callback is missing an authorization code. Return to DSH and start again.",
		successTitle: "Authorization succeeded",
		successMessage: "You can close this page and return to DSH.",
		failedTitle: "Authorization failed",
		failedMessage: (reason) => `Authorization failed. Return to DSH and try again: ${reason}`,
		returnLink: "Return to DSH app",
		returnWebLink: "or open DSH Web in a new tab"
	}
};
function pageLocale(value) {
	return typeof value === "string" && value.toLowerCase().startsWith("en") ? "en" : "zh";
}
function codeChallenge(verifier) {
	return createHash("sha256").update(verifier).digest("base64url");
}
function escapeHtml(value) {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;").replaceAll("'", "&#39;");
}
function callbackPathOf(redirectUri) {
	if (!redirectUri) return DEFAULT_CALLBACK_PATH;
	try {
		return new URL(redirectUri).pathname || DEFAULT_CALLBACK_PATH;
	} catch {
		return DEFAULT_CALLBACK_PATH;
	}
}
function originOf(getOrigin) {
	if (!getOrigin) return void 0;
	try {
		const value = getOrigin();
		if (!value) return void 0;
		const url = new URL(value);
		if (!url.hostname || url.username || url.password) return void 0;
		return url.origin;
	} catch {
		return;
	}
}
function buildAuthorizeUrl(config, redirectUri, state, challenge) {
	const url = new URL(withDshPluginName(config.oauthAuthorizeUrl));
	url.searchParams.set("client_id", config.oauthClientId);
	url.searchParams.set("redirect_uri", redirectUri);
	url.searchParams.set("response_type", "code");
	url.searchParams.set("scope", config.oauthScope);
	url.searchParams.set("state", state);
	url.searchParams.set("code_challenge", challenge);
	url.searchParams.set("code_challenge_method", "S256");
	return url.href;
}
function htmlPage(title, message, returnUrl, returnLabel, tone = "error", webFallbackLabel) {
	const icon = tone === "success" ? "✓" : "!";
	const accent = tone === "success" ? "#16a34a" : "#dc2626";
	const accentSoft = tone === "success" ? "rgba(22,163,74,.12)" : "rgba(220,38,38,.12)";
	const desktopLink = returnUrl ? `<a class="button" href="dsh://open">${escapeHtml(returnLabel)}</a>` : "";
	const webLink = returnUrl && webFallbackLabel ? `<p class="fallback"><a href="${escapeHtml(returnUrl)}">${escapeHtml(webFallbackLabel)}</a></p>` : "";
	const autoClose = tone === "success" ? "<script>setTimeout(function(){try{window.close()}catch(e){}},1500)<\/script>" : "";
	return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
:root{color-scheme:light dark}
*{box-sizing:border-box}
body{
  margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
  padding:24px;background:#f6f7fb;color:#1f2329;
  font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;
  -webkit-font-smoothing:antialiased;
}
.card{
  width:100%;max-width:440px;background:#fff;border:1px solid #e8eaee;border-radius:16px;
  padding:28px 26px;text-align:center;box-shadow:0 12px 32px rgba(15,23,42,.06);
}
.badge{
  width:44px;height:44px;margin:0 auto 14px;border-radius:50%;
  display:flex;align-items:center;justify-content:center;
  font-size:22px;font-weight:700;color:${accent};background:${accentSoft};
}
h1{margin:0 0 8px;font-size:17px;line-height:26px;font-weight:600}
p{margin:0;font-size:13px;line-height:21px;color:#5c6572}
.button{
  display:inline-block;margin-top:18px;padding:7px 16px;border-radius:999px;
  background:#1f2329;color:#fff;font-size:13px;line-height:20px;text-decoration:none;
}
.button:hover{opacity:.9}
.fallback{margin-top:10px}
.fallback a{color:#5c6572;font-size:12px;text-decoration:none;border-bottom:1px dashed currentColor}
.hint{margin-top:14px;font-size:12px;color:#8a929e}
@media (prefers-color-scheme: dark){
  body{background:#17181b;color:#eef0f3}
  .card{background:#1f2126;border-color:#2c2f36;box-shadow:none}
  p{color:#a7aeb9}
  .button{background:#eef0f3;color:#17181b}
  .fallback a{color:#a7aeb9}
  .hint{color:#8a929e}
}
</style>
</head>
<body>
<main class="card">
  <div class="badge" aria-hidden="true">${icon}</div>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(message)}</p>
  ${desktopLink}
  ${webLink}
  <div class="hint">DeepSeek Harness</div>
</main>
${autoClose}
</body>
</html>`;
}
function createDomeryOAuth(config, options = {}) {
	const fetchImpl = options.fetchImpl ?? fetch;
	const callbackPath = callbackPathOf(config.oauthRedirectUri.trim());
	let active;
	let verification;
	/**
	* 服务端校验 token，结果缓存 VERIFY_TTL_MS。
	* 鉴权失败判定为 invalid；网络/超时等判定为 unavailable，不能据此说用户没登录。
	*/
	async function inspectToken(token) {
		const verify = options.verifyToken;
		if (!verify) return { verdict: "valid" };
		if (verification && verification.token === token && Date.now() - verification.at < VERIFY_TTL_MS) return {
			verdict: verification.verdict,
			...verification.detail ? { detail: verification.detail } : {}
		};
		let next;
		try {
			await verify(token);
			next = {
				token,
				at: Date.now(),
				verdict: "valid"
			};
		} catch (error) {
			const kind = error instanceof DomeryApiError ? error.kind : void 0;
			const detail = error instanceof DomeryApiError ? `${error.kind}: ${error.message}` : error instanceof Error ? error.message : String(error);
			next = {
				token,
				at: Date.now(),
				verdict: kind === "auth" ? "invalid" : "unavailable",
				detail
			};
		}
		verification = next;
		return {
			verdict: next.verdict,
			...next.detail ? { detail: next.detail } : {}
		};
	}
	function resolveRedirectUri() {
		const explicit = config.oauthRedirectUri.trim();
		if (explicit) {
			let url;
			try {
				url = new URL(explicit);
			} catch {
				throw new Error("oauthRedirectUri 不是合法的 URL");
			}
			if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("oauthRedirectUri 必须是 http(s) URL，且不能包含用户名或密码");
			const origin$1 = originOf(options.getOrigin);
			if (origin$1 && url.origin !== origin$1) throw new Error("oauthRedirectUri 必须位于当前 DSH 地址下，回调才能由 DSH 接收");
			return url.href;
		}
		const origin = originOf(options.getOrigin);
		if (!origin) throw new Error("无法确定 DSH 回调地址，请在插件配置中设置 oauthRedirectUri");
		return new URL(DEFAULT_CALLBACK_PATH, origin).href;
	}
	function currentResult() {
		if (!active) return {
			status: "none",
			authorizeUrl: "",
			redirectUri: "",
			message: "当前没有进行中的授权，请先调用 html_dashboard_oauth_login。"
		};
		if ((active.status === "pending" || active.status === "exchanging") && active.expiresAt <= Date.now()) {
			active.status = "expired";
			active.message = "授权已过期，请重新调用 html_dashboard_oauth_login。";
		}
		return {
			status: active.status === "exchanging" ? "pending" : active.status,
			authorizeUrl: active.authorizeUrl,
			redirectUri: active.redirectUri,
			message: active.message,
			...active.detail ? { detail: active.detail } : {}
		};
	}
	async function exchangeCode(code, attempt) {
		const controller = new AbortController();
		const timeout = setTimeout(() => controller.abort(/* @__PURE__ */ new Error("request timeout")), config.requestTimeoutMs);
		try {
			const form = new URLSearchParams({
				grant_type: "authorization_code",
				code,
				redirect_uri: attempt.redirectUri,
				client_id: config.oauthClientId,
				code_verifier: attempt.verifier
			});
			const response = await fetchWithRetry(config.oauthTokenUrl, {
				method: "POST",
				headers: {
					"Content-Type": "application/x-www-form-urlencoded",
					Accept: "application/json"
				},
				body: form,
				signal: controller.signal
			}, { fetchImpl });
			let bodyText = "";
			try {
				bodyText = await response.text();
			} catch {
				bodyText = "";
			}
			let payload;
			try {
				const parsed = bodyText ? JSON.parse(bodyText) : void 0;
				payload = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : void 0;
			} catch {
				payload = void 0;
			}
			const accessToken = typeof payload?.access_token === "string" ? payload.access_token : "";
			if (!response.ok || !accessToken) {
				const details = [
					typeof payload?.error === "string" ? payload.error : "",
					typeof payload?.error_description === "string" ? payload.error_description : "",
					typeof payload?.message === "string" ? payload.message : "",
					typeof payload?.traceId === "string" ? `traceId=${payload.traceId}` : ""
				].filter(Boolean).join(": ");
				throw new Error(details || `HTTP ${response.status}${bodyText ? ` ${bodyText.slice(0, 200)}` : ""}`);
			}
			return accessToken;
		} finally {
			clearTimeout(timeout);
		}
	}
	function sendHtml(response, status, title, message, returnUrl, returnLabel, tone = "error") {
		response.writeHead(status, {
			"content-type": "text/html; charset=utf-8",
			"cache-control": "no-store",
			"referrer-policy": "no-referrer"
		});
		response.end(htmlPage(title, message, returnUrl, returnLabel, tone, PAGE_TEXT[active?.locale ?? "zh"].returnWebLink));
	}
	async function handleCallback(request, response) {
		const returnUrl = originOf(options.getOrigin);
		const text = PAGE_TEXT[active?.locale ?? "zh"];
		if (request.method !== "GET") {
			response.writeHead(405, {
				"content-type": "text/plain; charset=utf-8",
				"cache-control": "no-store",
				"referrer-policy": "no-referrer"
			});
			response.end("Method Not Allowed");
			return;
		}
		let parsed;
		try {
			parsed = new URL(request.url ?? "/", "http://localhost");
		} catch {
			sendHtml(response, 400, text.invalidRequestTitle, text.invalidRequestMessage, returnUrl, text.returnLink);
			return;
		}
		if (parsed.pathname !== callbackPath) {
			sendHtml(response, 404, text.callbackNotFoundTitle, text.callbackNotFoundMessage, returnUrl, text.returnLink);
			return;
		}
		const state = parsed.searchParams.get("state") ?? "";
		const code = parsed.searchParams.get("code") ?? "";
		const error = parsed.searchParams.get("error") ?? "";
		const errorDescription = parsed.searchParams.get("error_description") ?? error;
		if (!active || active.status !== "pending" || state !== active.state || active.expiresAt <= Date.now()) {
			sendHtml(response, 400, text.expiredTitle, text.expiredMessage, returnUrl, text.returnLink);
			return;
		}
		if (error) {
			active.status = "failed";
			active.detail = errorDescription || error;
			active.message = `授权失败：${active.detail}`;
			sendHtml(response, 200, text.incompleteTitle, text.incompleteMessage, returnUrl, text.returnLink);
			return;
		}
		if (!code) {
			active.status = "failed";
			active.detail = "missing authorization code";
			active.message = "授权失败：回调缺少 code";
			sendHtml(response, 400, text.missingCodeTitle, text.missingCodeMessage, returnUrl, text.returnLink);
			return;
		}
		active.status = "exchanging";
		try {
			await saveToken(config, await exchangeCode(code, active));
			active.status = "authorized";
			active.message = "授权成功，token 已保存。";
			sendHtml(response, 200, text.successTitle, text.successMessage, returnUrl, text.returnLink, "success");
		} catch (errorValue) {
			const reason = errorValue instanceof Error ? errorValue.message : String(errorValue);
			active.status = "failed";
			active.detail = reason;
			active.message = `授权失败：${reason}`;
			sendHtml(response, 200, text.failedTitle, text.failedMessage(reason), returnUrl, text.returnLink);
		}
	}
	return {
		callbackPath,
		startLogin(locale) {
			const redirectUri = resolveRedirectUri();
			const now = Date.now();
			const attemptLocale = pageLocale(locale);
			if (active && (active.status === "pending" || active.status === "exchanging") && active.expiresAt > now && active.redirectUri === redirectUri) {
				active.locale = attemptLocale;
				return {
					status: "pending",
					authorizeUrl: active.authorizeUrl,
					redirectUri: active.redirectUri,
					message: active.message
				};
			}
			const verifier = randomBytes(64).toString("base64url");
			const state = randomBytes(24).toString("base64url");
			const authorizeUrl = buildAuthorizeUrl(config, redirectUri, state, codeChallenge(verifier));
			active = {
				state,
				verifier,
				redirectUri,
				authorizeUrl,
				createdAt: now,
				expiresAt: now + ATTEMPT_TTL_MS,
				status: "pending",
				message: "请在浏览器打开授权页面完成授权，然后返回 DSH。",
				locale: attemptLocale
			};
			return {
				status: "pending",
				authorizeUrl,
				redirectUri,
				message: active.message
			};
		},
		async waitForLogin(timeoutMs = LOGIN_WAIT_MS) {
			const deadline = Date.now() + Math.max(0, timeoutMs);
			for (;;) {
				const result = currentResult();
				if (result.status !== "pending") return result;
				const remaining = deadline - Date.now();
				if (remaining <= 0) return result;
				await new Promise((done) => setTimeout(done, Math.min(250, remaining)));
			}
		},
		async status() {
			const current = currentResult();
			const token = await readBestToken(config);
			const signedIn = token.length > 0;
			if (current.status === "pending") return {
				signedIn,
				status: "pending",
				authorizeUrl: current.authorizeUrl,
				message: current.message,
				...current.detail ? { detail: current.detail } : {}
			};
			if (signedIn) {
				const verdict = await inspectToken(token);
				if (verdict.verdict === "invalid") return {
					signedIn: false,
					status: "expired",
					message: "登录已失效，请重新登录。",
					...verdict.detail ? { detail: verdict.detail } : {}
				};
				await saveToken(config, token).catch(() => void 0);
				return {
					signedIn: true,
					status: "signed_in"
				};
			}
			if (current.status === "failed" || current.status === "expired") return {
				signedIn: false,
				status: current.status,
				message: current.message,
				...current.detail ? { detail: current.detail } : {}
			};
			return {
				signedIn: false,
				status: "signed_out"
			};
		},
		handleCallback,
		dispose() {
			active = void 0;
		}
	};
}

//#endregion
//#region src/oauth-api.ts
function jsonResponse$4(status, body) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store"
		}
	});
}
/** 插件首页调用：发起授权或查询当前登录状态。 */
async function handleDomeryOAuthApi(oauth, request) {
	if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get("content-type") ?? "")) return jsonResponse$4(415, {
		error: "invalid_request",
		message: "请从 DSH 插件页发起登录。"
	});
	let body;
	try {
		body = await request.json();
	} catch {
		body = void 0;
	}
	const action = body !== null && typeof body === "object" ? body.action : void 0;
	const locale = body !== null && typeof body === "object" ? body.locale : void 0;
	if (action !== "start" && action !== "check") return jsonResponse$4(400, {
		error: "invalid_action",
		message: "无效的登录操作。"
	});
	try {
		if (action === "start") oauth.startLogin(typeof locale === "string" ? locale : void 0);
		return jsonResponse$4(200, await oauth.status());
	} catch (error) {
		return jsonResponse$4(502, {
			error: "start_failed",
			message: "无法发起登录，请稍后重试。",
			detail: error instanceof Error ? error.message : String(error)
		});
	}
}

//#endregion
//#region src/artifacts-store.ts
const MAX_STORED_ARTIFACTS = 200;
const MAX_TITLE_LENGTH = 120;
function decodeBasicEntities(text) {
	return text.replace(/&amp;/gi, "&").replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, "\"").replace(/&#39;|&apos;/gi, "'").replace(/&nbsp;/gi, " ");
}
/** 从 HTML 里取 <title> 作为报告名；取不到返回空串。 */
function extractHtmlTitle(html) {
	const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
	if (!match) return "";
	return decodeBasicEntities(match[1].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim()).slice(0, MAX_TITLE_LENGTH);
}
/** 文件名兜底的可读名字：去掉扩展名，把下划线和连字符换成空格。 */
function fallbackArtifactTitle(fileName) {
	return fileName.replace(/^.*[\\/]/, "").replace(/\.(?:html?|HTML?)$/, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH) || "HTML 看板";
}
function expandHome$1(path) {
	if (path === "~") return homedir();
	if (path.startsWith("~/")) return join(homedir(), path.slice(2));
	return resolve(path);
}
/** 产物记录与 token 放在同一个插件目录下。 */
function artifactsFileFor(tokenFile) {
	return join(dirname(expandHome$1(tokenFile)), "artifacts.json");
}
function normalizeStored(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return void 0;
	const root = value;
	const text = (key) => typeof root[key] === "string" ? root[key].trim() : "";
	const conversationId = text("conversationId");
	const fileName = text("fileName");
	if (!conversationId || !fileName) return void 0;
	return {
		conversationId,
		fileName,
		sourcePath: text("sourcePath"),
		platformUrl: text("platformUrl"),
		title: text("title") || fallbackArtifactTitle(fileName),
		createdAt: text("createdAt")
	};
}
async function readStoredArtifacts(file) {
	try {
		const raw = await readFile(file, "utf8");
		const parsed = JSON.parse(raw);
		const list = Array.isArray(parsed) ? parsed : parsed?.artifacts;
		if (!Array.isArray(list)) return [];
		return list.map(normalizeStored).filter((item) => item !== void 0);
	} catch {
		return [];
	}
}
async function writeStoredArtifacts(file, artifacts) {
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, `${JSON.stringify({
		version: 1,
		artifacts
	}, null, 2)}\n`, "utf8");
}
/** 记录一次成功定位的 HTML 产物；同会话同文件名的记录会被更新并移到最前。 */
async function recordArtifact(file, entry) {
	const current = await readStoredArtifacts(file);
	const next = {
		conversationId: entry.conversationId,
		fileName: entry.fileName,
		sourcePath: entry.sourcePath,
		platformUrl: entry.platformUrl,
		title: entry.title?.trim() || fallbackArtifactTitle(entry.fileName),
		createdAt: entry.createdAt ?? (/* @__PURE__ */ new Date()).toISOString()
	};
	const artifacts = [next, ...current.filter((item) => !(item.conversationId === next.conversationId && item.fileName === next.fileName))].slice(0, MAX_STORED_ARTIFACTS);
	await writeStoredArtifacts(file, artifacts);
	return artifacts;
}
async function removeArtifact(file, conversationId, fileName) {
	const current = await readStoredArtifacts(file);
	const artifacts = current.filter((item) => !(item.conversationId === conversationId && item.fileName === fileName));
	if (artifacts.length !== current.length) await writeStoredArtifacts(file, artifacts);
	return artifacts;
}
function jsonResponse$3(status, body) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store"
		}
	});
}
/**
* GET  /api/ai-dashboard/artifacts                  → { artifacts }
* DELETE /api/ai-dashboard/artifacts?conversationId=&fileName= → { artifacts }
*/
async function handleDomeryArtifactsApi(tokenFile, request, platformUrlPrefix = "") {
	const file = artifactsFileFor(tokenFile);
	const withCurrentPlatformUrl = (artifacts) => {
		if (!platformUrlPrefix) return artifacts;
		return artifacts.map((artifact) => ({
			...artifact,
			platformUrl: platformUrl(platformUrlPrefix, artifact.conversationId)
		}));
	};
	try {
		if (request.method === "DELETE") {
			const query = new URL(request.url).searchParams;
			const conversationId = (query.get("conversationId") ?? "").trim();
			const fileName = (query.get("fileName") ?? "").trim();
			if (!conversationId || !fileName) return jsonResponse$3(400, {
				error: "invalid_request",
				message: "缺少会话 ID 或文件名。"
			});
			return jsonResponse$3(200, { artifacts: withCurrentPlatformUrl(await removeArtifact(file, conversationId, fileName)) });
		}
		return jsonResponse$3(200, { artifacts: withCurrentPlatformUrl(await readStoredArtifacts(file)) });
	} catch (error) {
		return jsonResponse$3(500, {
			error: "artifacts_failed",
			message: error instanceof Error ? error.message : String(error)
		});
	}
}

//#endregion
//#region src/dashboard-sql.ts
const DASHBOARD_SQL_ROUTE = "/api/ai-dashboard/dashboard-sql";
const DASHBOARD_SQL_ACTION = "execute_dashboard_sql";
const LEGACY_DASHBOARD_SQL_ENDPOINT = "/external/knowledge-workshop/query/execute_dashboard_sql";
const BRIDGE_MARKER = "data-dsh-dashboard-sql-bridge";
const LEGACY_ENDPOINT_PATTERN = /(['"`])(?:https?:\/\/[^'"`\s]+)?\/external\/knowledge-workshop\/query\/execute_dashboard_sql\1/g;
const LEGACY_ENDPOINT_ESCAPED_PATTERN = /\\\/external\\\/knowledge-workshop\\\/query\\\/execute_dashboard_sql/g;
const LEGACY_DASHBOARD_SQL_ESCAPED_ENDPOINT = "\\/external\\/knowledge-workshop\\/query\\/execute_dashboard_sql";
const BRIDGE_SCRIPT = [
	`<script ${BRIDGE_MARKER}>`,
	"(function () {",
	"  var originalFetch = window.fetch;",
	"  if (typeof originalFetch !== \"function\") return;",
	"  var pending = {};",
	"  var seq = 0;",
	`  var route = ${JSON.stringify(DASHBOARD_SQL_ROUTE)};`,
	"  function pathOf(input) {",
	"    var raw = typeof input === \"string\" ? input : (input && input.url) || \"\";",
	"    try { return new URL(raw, window.location.href).pathname; } catch (error) { return raw; }",
	"  }",
	"  window.addEventListener(\"message\", function (event) {",
	"    if (event.source !== window.parent) return;",
	"    var data = event.data;",
	"    if (!data || data.source !== \"ai-dashboard-host\" || data.type !== \"execute-dashboard-sql:result\") return;",
	"    var job = pending[data.id];",
	"    if (!job) return;",
	"    delete pending[data.id];",
	"    job.resolve(new Response(data.body, {",
	"      status: data.status || 200,",
	"      headers: { \"Content-Type\": \"application/json\" }",
	"    }));",
	"  });",
	"  window.fetch = function (input, init) {",
	"    var isTarget = false;",
	"    try { isTarget = pathOf(input) === route; } catch (error) {}",
	"    var method = (init && init.method) || (input && input.method) || \"GET\";",
	"    if (!isTarget || String(method).toUpperCase() !== \"POST\" || window.parent === window) {",
	"      return originalFetch.apply(this, arguments);",
	"    }",
	"    return new Promise(function (resolve, reject) {",
	"      var id = \"dsh-sql-\" + (++seq) + \"-\" + Date.now();",
	"      pending[id] = { resolve: resolve, reject: reject };",
	"      try {",
	"        window.parent.postMessage({",
	"          source: \"ai-dashboard-preview\",",
	"          type: \"execute-dashboard-sql\",",
	"          id: id,",
	"          body: init.body",
	"        }, \"*\");",
	"      } catch (error) {",
	"        delete pending[id];",
	"        reject(error);",
	"      }",
	"    });",
	"  };",
	"})();",
	"<\/script>"
].join("\n");
async function readToken$3(config) {
	return readBestToken(config);
}
function jsonResponse$2(status, body) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
			"x-content-type-options": "nosniff"
		}
	});
}
function errorResponse$1(status, message) {
	return jsonResponse$2(status, {
		code: status,
		message,
		data: {
			success: false,
			errorMsg: message
		}
	});
}
function sameOrigin$1(request) {
	const origin = request.headers.get("origin");
	if (!origin) return true;
	try {
		return new URL(origin).host === new URL(request.url).host;
	} catch {
		return false;
	}
}
async function readJsonObject(request) {
	if ((request.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase() !== "application/json") throw Object.assign(/* @__PURE__ */ new Error("请求体必须是 application/json"), { status: 415 });
	let body;
	try {
		body = await request.json();
	} catch {
		throw Object.assign(/* @__PURE__ */ new Error("请求体不是有效的 JSON"), { status: 400 });
	}
	if (body === null || typeof body !== "object" || Array.isArray(body)) throw Object.assign(/* @__PURE__ */ new Error("请求体必须是 JSON 对象"), { status: 400 });
	return body;
}
function nonEmptyString(value) {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : void 0;
}
function isPlainObject(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}
/** 将客户端请求归一化为 execute_dashboard_sql action 的 params。 */
function normalizeDashboardSqlRequest(body) {
	let raw = body;
	if (body.action !== void 0) {
		if (body.action !== DASHBOARD_SQL_ACTION) return { error: `不支持的 action: ${String(body.action)}` };
		if (!isPlainObject(body.params)) return { error: "params 必须是 JSON 对象" };
		raw = body.params;
	}
	const queryId = nonEmptyString(raw.queryId);
	if (!queryId) return { error: "queryId 不能为空" };
	const params = { queryId };
	if (raw.dashboardId !== void 0) {
		if (typeof raw.dashboardId !== "string") return { error: "dashboardId 必须是字符串" };
		if (raw.dashboardId.trim()) params.dashboardId = raw.dashboardId.trim();
	}
	if (raw.assetId !== void 0) {
		if (!Array.isArray(raw.assetId) || raw.assetId.some((item) => typeof item !== "string")) return { error: "assetId 必须是字符串数组" };
		const assetId = raw.assetId.map((item) => item.trim()).filter(Boolean);
		if (assetId.length > 0) params.assetId = assetId;
	}
	if (raw.sqlTemplate !== void 0) {
		if (typeof raw.sqlTemplate !== "string") return { error: "sqlTemplate 必须是字符串" };
		if (raw.sqlTemplate.trim()) params.sqlTemplate = raw.sqlTemplate;
	}
	if (raw.sql !== void 0) {
		if (typeof raw.sql !== "string") return { error: "sql 必须是字符串" };
		if (raw.sql.trim()) params.sql = raw.sql;
	}
	if (params.sql === void 0 && params.sqlTemplate === void 0) return { error: "sql 与 sqlTemplate 至少传一个" };
	if (raw.params !== void 0) {
		if (!isPlainObject(raw.params)) return { error: "params 必须是 JSON 对象" };
		params.params = raw.params;
	}
	if (raw.forceRefresh !== void 0) {
		if (typeof raw.forceRefresh !== "boolean") return { error: "forceRefresh 必须是布尔值" };
		params.forceRefresh = raw.forceRefresh;
	}
	return { params };
}
function apiErrorStatus(error) {
	switch (error.kind) {
		case "auth": return 401;
		case "auth-service": return 503;
		case "timeout": return 504;
		case "network":
		case "ssl": return 502;
		default: return 400;
	}
}
/** POST /api/ai-dashboard/dashboard-sql：同源预览调用Axirow execute_dashboard_sql。 */
async function handleDashboardSql(config, request) {
	if (request.method !== "POST") return errorResponse$1(405, "仅支持 POST");
	if (!sameOrigin$1(request)) return errorResponse$1(403, "拒绝跨站执行看板查询");
	try {
		const normalized = normalizeDashboardSqlRequest(await readJsonObject(request));
		if (!normalized.params) return errorResponse$1(400, normalized.error ?? "参数无效");
		const token = await readToken$3(config);
		if (!token) return errorResponse$1(401, "请点击下方按钮登录");
		return jsonResponse$2(200, await makeDomeryApi({
			apiUrl: config.apiUrl,
			token,
			timeoutMs: config.requestTimeoutMs
		}, fetch, request.signal).executeDashboardSql(normalized.params));
	} catch (error) {
		if (error instanceof DomeryApiError) return errorResponse$1(apiErrorStatus(error), error.message);
		return errorResponse$1(typeof error?.status === "number" ? error.status : 500, error instanceof Error ? error.message : String(error));
	}
}
/** 找到 JS 对象字面量对应的右花括号；跳过字符串中的括号。 */
function findObjectLiteralEnd(text, openIndex) {
	let depth = 0;
	let quote = "";
	let escaped = false;
	let lineComment = false;
	let blockComment = false;
	for (let index = openIndex; index < text.length; index += 1) {
		const char = text[index];
		const next = text[index + 1];
		if (lineComment) {
			if (char === "\n") lineComment = false;
			continue;
		}
		if (blockComment) {
			if (char === "*" && next === "/") {
				blockComment = false;
				index += 1;
			}
			continue;
		}
		if (quote) {
			if (escaped) escaped = false;
			else if (char === "\\") escaped = true;
			else if (char === quote) quote = "";
			continue;
		}
		if (char === "/" && next === "/") {
			lineComment = true;
			index += 1;
			continue;
		}
		if (char === "/" && next === "*") {
			blockComment = true;
			index += 1;
			continue;
		}
		if (char === "\"" || char === "'" || char === "`") {
			quote = char;
			continue;
		}
		if (char === "{") depth += 1;
		if (char === "}") {
			depth -= 1;
			if (depth === 0) return index;
		}
	}
	return -1;
}
/** 把 fetch 的 JSON.stringify({...}) 请求体包成新的 action 请求信封。 */
function wrapDashboardSqlRequestBodies(html) {
	let result = html;
	let searchFrom = 0;
	while (searchFrom < result.length) {
		const routeIndex = result.indexOf(DASHBOARD_SQL_ROUTE, searchFrom);
		if (routeIndex < 0) break;
		const tailStart = routeIndex + 31;
		const tail = result.slice(tailStart, tailStart + 5e3);
		const match = /\bbody\s*:\s*JSON\.stringify\s*\(\s*\{/.exec(tail);
		if (!match) {
			searchFrom = tailStart;
			continue;
		}
		const openBrace = tailStart + match.index + match[0].lastIndexOf("{");
		const closeBrace = findObjectLiteralEnd(result, openBrace);
		if (closeBrace < 0) {
			searchFrom = tailStart;
			continue;
		}
		const objectLiteral = result.slice(openBrace, closeBrace + 1);
		if ((/* @__PURE__ */ new RegExp(`\\baction\\s*:\\s*['"]${DASHBOARD_SQL_ACTION}['"]`)).test(objectLiteral)) {
			searchFrom = closeBrace + 1;
			continue;
		}
		const replacement = `{ action: '${DASHBOARD_SQL_ACTION}', params: ${objectLiteral} }`;
		result = result.slice(0, openBrace) + replacement + result.slice(closeBrace + 1);
		searchFrom = openBrace + replacement.length;
	}
	return result;
}
function injectBridgeScript(html) {
	const head = /<head\b[^>]*>/i.exec(html);
	if (head) {
		const at = head.index + head[0].length;
		return `${html.slice(0, at)}\n${BRIDGE_SCRIPT}${html.slice(at)}`;
	}
	const root = /<html\b[^>]*>/i.exec(html);
	if (root) {
		const at = root.index + root[0].length;
		return `${html.slice(0, at)}\n${BRIDGE_SCRIPT}${html.slice(at)}`;
	}
	return `${BRIDGE_SCRIPT}\n${html}`;
}
/**
* 每次从Axirow读取 HTML 后调用：
* - 替换旧的 execute_dashboard_sql fetch 地址；
* - 把其请求体改为 `{ action, params }` 信封；
* - 注入 iframe postMessage 桥，让沙箱预览也能通过宿主执行查询。
*/
function rewriteDashboardSqlHtml(html) {
	if (!html.includes(LEGACY_DASHBOARD_SQL_ENDPOINT) && !html.includes(LEGACY_DASHBOARD_SQL_ESCAPED_ENDPOINT)) return html;
	let result = html.replace(LEGACY_ENDPOINT_PATTERN, (_match, quote) => `${quote}${DASHBOARD_SQL_ROUTE}${quote}`);
	result = result.replace(LEGACY_ENDPOINT_ESCAPED_PATTERN, DASHBOARD_SQL_ROUTE.replaceAll("/", "\\/"));
	result = wrapDashboardSqlRequestBodies(result);
	if (!result.includes(BRIDGE_MARKER)) result = injectBridgeScript(result);
	return result;
}

//#endregion
//#region src/artifact-preview.ts
/** 只预览 HTML 产物：从Axirow取回 HTML 原文，由同源 iframe 加载。 */
const PREVIEW_CACHE_TTL_MS = 600 * 1e3;
const MAX_ARTIFACT_BYTES = 40 * 1024 * 1024;
const htmlCache = /* @__PURE__ */ new Map();
function cacheGet(cache, key) {
	const hit = cache.get(key);
	if (!hit) return void 0;
	if (hit.expires <= Date.now()) {
		cache.delete(key);
		return;
	}
	return hit.value;
}
function cacheSet(cache, key, value) {
	if (cache.size > 32) cache.clear();
	cache.set(key, {
		expires: Date.now() + PREVIEW_CACHE_TTL_MS,
		value
	});
}
function jsonResponse$1(status, body) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store"
		}
	});
}
async function readToken$2(config) {
	return readBestToken(config);
}
function isHtmlFileName(name$1) {
	const base = basenameOfPath(name$1).toLowerCase();
	return base.endsWith(".html") || base.endsWith(".htm");
}
function pickFile(files, fileName) {
	const wanted = fileName.trim();
	const byName = files.find((file) => file.name === wanted || basenameOfPath(file.path) === wanted);
	if (byName) return byName;
	const lowered = wanted.toLowerCase();
	return files.find((file) => (file.name || file.path).toLowerCase() === lowered);
}
async function loadHtmlBytes(config, conversationId, fileName, signal) {
	const token = await readToken$2(config);
	if (!token) throw new Error("还没有登录，请先登录后重试。");
	const file = pickFile(normalizeWorkspaceFiles(await makeDomeryApi({
		apiUrl: config.apiUrl,
		token,
		timeoutMs: config.requestTimeoutMs
	}, fetch, signal).workspaceFiles(conversationId)), fileName);
	if (!file) throw new Error(`会话里没有找到 HTML 产物「${fileName}」。`);
	if (!isHtmlFileName(file.name) && !isHtmlFileName(file.path)) throw new Error(`「${fileName}」不是 HTML 产物，无法预览。`);
	if (!file.fileUrl) throw new Error(`产物「${fileName}」没有可用的预览链接。`);
	const response = await fetchWithRetry(file.fileUrl, { signal });
	if (!response.ok) throw new Error(`读取产物失败：HTTP ${response.status}`);
	if (Number(response.headers.get("content-length") ?? "0") > MAX_ARTIFACT_BYTES) throw new Error("产物过大，请去Axirow查看。");
	const bytes = new Uint8Array(await response.arrayBuffer());
	if (bytes.byteLength === 0) throw new Error("产物内容为空。");
	if (bytes.byteLength > MAX_ARTIFACT_BYTES) throw new Error("产物过大，请去Axirow查看。");
	return bytes;
}
/** GET /api/ai-dashboard/artifact/html：返回 HTML 产物原文，供同源 iframe 加载。 */
async function handleDomeryArtifactHtml(config, request) {
	const query = new URL(request.url).searchParams;
	const conversationId = (query.get("conversationId") ?? "").trim();
	const fileName = (query.get("fileName") ?? "").trim();
	if (!conversationId || !fileName) return jsonResponse$1(400, {
		error: "invalid_request",
		message: "缺少产物会话或文件名。"
	});
	if (!isHtmlFileName(fileName)) return jsonResponse$1(400, {
		error: "invalid_request",
		message: "只能预览 HTML 产物。"
	});
	try {
		const key = `${conversationId}:${fileName}`;
		const html = cacheGet(htmlCache, key) ?? await (async () => {
			const bytes = await loadHtmlBytes(config, conversationId, fileName, request.signal);
			const text = rewriteDashboardSqlHtml(new TextDecoder("utf-8").decode(bytes));
			cacheSet(htmlCache, key, text);
			return text;
		})();
		return new Response(html, {
			status: 200,
			headers: {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "private, max-age=300",
				"content-security-policy": "default-src * data: blob: 'unsafe-inline' 'unsafe-eval'"
			}
		});
	} catch (error) {
		return new Response(error instanceof Error ? error.message : String(error), {
			status: 502,
			headers: { "content-type": "text/plain; charset=utf-8" }
		});
	}
}

//#endregion
//#region src/skill.ts
const PROVIDER_NAME = "ai-dashboard";
const SKILL_NAME = "ai-data-dashboard";
const CANDIDATES = [{
	name: SKILL_NAME,
	description: "用户要把数据报告或分析结论生成动态 HTML 看板 / HTML 页面，或提到将结论做成看板、预览或定位已生成的 HTML 产物时使用：按「准备结论 → html_dashboard_generate → html_dashboard_poll → html_dashboard_fetch_artifact」执行。本技能只做结论转动态 HTML 看板，不负责查数、分析、PPT 或插画报告。",
	invocation: {
		modelInvocable: true,
		userInvocable: true
	},
	provider: PROVIDER_NAME,
	source: "bundled",
	rank: BUNDLED_SKILL_RANK,
	locator: SKILL_NAME
}];
const BODY = `# 数据报告结论生成动态 HTML 看板

本技能只做一件事：把**已有的数据报告 / 分析结论**转成动态 HTML 看板。插件另外提供Axirow语义库、知识项与数据连接的管理工具（semantic_repo_* / knowledge_item_list / data_connection_* / data_database_list / data_table_list），不在本技能范围内。本技能不负责查数据、做分析，也不生成 PPT / 插画报告，不提供分析产物文件下载。

## 报告样式

聊天输入框工具行里的「报告样式」选择器提供：学术报告风、黑金商务风、数据看板风、漫画风、象牙白商务风、赛博朋克风（默认不指定）。用户选中后，插件会把它拼进 \`html_dashboard_generate\` 发给Axirow的指令里（如「请使用「学术报告风」生成动态HTML看板」）；你不需要自己再拼，也不要在 \`conclusion\` 里改写样式。

聊天框下方的「数据语义库」选择器支持多选，用于选择问数和生成动态 HTML 看板时使用的语义库。选中结果保存在当前会话；调用 \`html_dashboard_generate\` 时插件会自动把选中的全部知识库作为 \`repo_info\` 传给Axirow。你不需要重复传知识库，也可用 \`repo_ids\` / \`repo_id\` 显式覆盖。

## 工作流

### 1. 准备结论
\`html_dashboard_generate\` 的 \`conclusion\` 必须是用户提供或上游分析工具给出的结论正文（Markdown 或纯文本）。保留原意、关键数字、口径和表格结构，不要自行改写数据或编造结论。

如果用户只给了问题、没有给出结论：不要要求用户先提供结论。如果用户消息带有「请直接使用当前已选知识库…不要再推荐知识库或让用户确认」的提示（来自推荐问题），说明知识库已经在会话中选中，直接调用 \`html_dashboard_generate\` 传入 \`question\`，不要再调用 \`semantic_repo_list\` 或让用户确认。否则若聊天框下方已选知识库，直接使用所选知识库；否则调用 \`semantic_repo_list\` 获取语义库列表，结合用户问题推荐 1 到 N 个相关语义库（覆盖我的与数据广场）并等待用户确认。然后调用 \`html_dashboard_generate\` 传入 \`question\` 和 \`repo_ids\`，由Axirow基于所选知识库分析并生成动态 HTML 看板。

### 2. 发起动态 HTML 看板生成
调用 \`html_dashboard_generate\`：

- \`conclusion\`：数据报告结论正文（与 \`question\` 至少传一个）。
- \`question\`：用户问题或分析需求；没有现成结论时传入，由Axirow基于所选知识库分析并生成看板。
- \`conversation_id\`：可选。如果结论来自Axirow上的某个会话，传入可以在原会话中继续。
- \`repo_ids\`：可选，语义库 repoId 列表；覆盖聊天框下方数据语义库选择器选中的语义库。
- \`repo_id\`：可选，单个语义库 repoId；覆盖当前选择。

传 \`conclusion\` 时，工具在结论末尾追加「请使用这个结论生成动态HTML看板，并将产物的详细路径写到结论中」；传 \`question\` 时追加「请使用所选知识库分析并生成动态HTML看板，并将产物的详细路径写到结论中」。同时调用 \`new\` 并传 \`tool_info\`（html-dashboard）和当前选中的知识库 \`repo_info\`；DSH 界面为英文时自动追加英文指令。返回 \`conversation_id\`、\`message_id\` 和Axirow链接：

\`\`\`
${PLATFORM_URL_PREFIX}<conversation_id>
\`\`\`

### 3. 等待生成
调用 \`html_dashboard_poll\`，传入 \`conversation_id\` 和 \`html_dashboard_generate\` 返回的 \`message_id\`。工具会按配置的间隔轮询，直到对应的 system 消息 \`status == 0\`；\`status == 1\` 表示仍在生成，继续等待；\`status\` 不是 0 或 1（或缺失）视为Axirow报错，工具会立即返回 \`error\` 并带上Axirow错误信息，此时不要继续等待，也不要把任务当作成功；直接告诉用户任务失败（附Axirow返回的错误信息），并把工具返回的Axirow链接作为 Markdown 链接给出，让用户点击跳到Axirow查看任务详情。动态 HTML 看板生成可能需要几分钟；返回 \`pending\` 或 \`timeout\` 时再次调用 \`html_dashboard_poll\` 继续等待。

### 4. 定位 HTML 产物
调用 \`html_dashboard_fetch_artifact\`，传入：

- \`conversation_id\`：生成会话 ID。
- \`conclusion\`：\`html_dashboard_poll\` 返回的生成结论（用于匹配结论里写出的产物路径）。
- \`artifact_type\`：固定传 \`"html"\`。

工具会在内部调用Axirow的会话产物接口，按结论中的路径找到 HTML 文件，返回产物卡片和去Axirow查看/编辑链接。不会下载文件；不要调用 \`present\`，也不要向用户提供 fileUrl 或下载链接。

### 5. 交付
简洁展示 \`html_dashboard_poll\` 返回的结论要点，并把用户引导去Axirow查看/编辑动态 HTML 看板。用户在 DSH 里也可以通过产物卡片或产物列表里的「预览」在右侧栏打开。\n\n工具结果会返回Axirow会话链接（\`https://axirow.ai/ai-chat?conversation=<id>\`）；请在回复中用 Markdown 链接提供它（例如 \`[在 DSH 中打开产物](<链接>)\`）。在 DSH 窗口内点击该链接会切到「看板」并打开对应产物；在外部浏览器点击会进入Axirow会话页。

不要跳过 \`html_dashboard_fetch_artifact\` 就直接结束；生成是异步的，必须先等 \`html_dashboard_poll\` 完成。不要把结论当普通回答发出去而不生成动态 HTML 看板，除非用户明确只要文字结论。

## 登录

需要登录时，优先调用 \`html_dashboard_oauth_login\` 发起 OAuth2 授权。授权按钮由卡片展示，不要向用户展开回调地址或链接参数，并结束本轮；用户完成浏览器授权后调用 \`html_dashboard_oauth_login_wait\` 检查结果，成功后 token 会自动保存，继续原请求。
也可以打开 ${TOKEN_PAGE_URL} 复制个人 token 交给助手，助手调用 \`html_dashboard_set_token\` 保存。
工具返回鉴权失败时，重新走上述登录流程。

## 异常处理

- 工具提示「还没有登录」或鉴权失败 → 走登录流程。
- 提示鉴权服务暂时不可用、网络失败或超时 → 稍后重试当前工具。
- 提示 HTTPS 证书校验失败 → 检查本机企业根证书链、系统时间与网络链路后重试。
- 无法定位 HTML 产物 → 确认 \`html_dashboard_poll\` 已完成且结论中包含 HTML 产物路径，再用 \`html_dashboard_poll\` 的结论调用 \`html_dashboard_fetch_artifact\`。
- 业务接口返回 code != 0 → 把工具返回的 message 原样告知用户。
`;
const domerySkillProvider = {
	name: PROVIDER_NAME,
	list: () => Promise.resolve(CANDIDATES),
	get: (candidate) => Promise.resolve({
		name: candidate.name,
		description: candidate.description,
		invocation: candidate.invocation,
		provider: PROVIDER_NAME,
		source: "bundled",
		content: BODY
	})
};

//#endregion
//#region src/styles.ts
/** 报告风格：客户端选择器、Host 路由、生成工具与测试共用的一份定义。 */
const REPORT_STYLES = [
	{
		id: "styleAcademicReport",
		label: "Academic Report",
		labelZh: "学术报告风"
	},
	{
		id: "styleBlackGoldBusiness",
		label: "Black Gold Business",
		labelZh: "黑金商务风"
	},
	{
		id: "styleDataDashboard",
		label: "Data Dashboard",
		labelZh: "数据看板风"
	},
	{
		id: "styleComic",
		label: "Comic",
		labelZh: "漫画风"
	},
	{
		id: "styleIvoryBusiness",
		label: "Ivory Business",
		labelZh: "象牙白商务风"
	},
	{
		id: "styleCyberpunk",
		label: "Cyberpunk",
		labelZh: "赛博朋克风"
	}
];
/** Axirow动态 HTML 看板（tool_info.html_style_name）使用的风格名称。 */
const PLATFORM_STYLE_NAMES = {
	styleAcademicReport: "学术汇报风",
	styleBlackGoldBusiness: "黑金商务风",
	styleDataDashboard: "数据看板风",
	styleComic: "漫画风",
	styleIvoryBusiness: "象牙商务风",
	styleCyberpunk: "赛博朋克风"
};
/** 不属于上面这些取值时返回空串（表示「默认风格 / 不指定」）。 */
function normalizeReportStyle(value) {
	if (typeof value !== "string") return "";
	const wanted = value.trim();
	return REPORT_STYLES.some((style) => style.id === wanted) ? wanted : "";
}
function reportStyleLabel(style, locale = "en") {
	const item = REPORT_STYLES.find((entry) => entry.id === style);
	if (!item) return style;
	return locale === "zh" ? item.labelZh : item.label;
}
function reportStylePlatformName(style) {
	const normalized = normalizeReportStyle(style);
	return normalized ? PLATFORM_STYLE_NAMES[normalized] : "";
}

//#endregion
//#region src/tools.ts
const OUTPUT_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		text: {
			type: "string",
			required: true
		},
		payload: {
			type: "json",
			required: true
		}
	}
};
const ARTIFACT_LABEL = "HTML";
function normalizeToolLocale(value) {
	return typeof value === "string" && value.toLowerCase().startsWith("zh") ? "zh" : "en";
}
function asPayload(meta$1) {
	return meta$1;
}
function output(meta$1, text) {
	return {
		text,
		payload: asPayload(meta$1)
	};
}
function expandHome(path) {
	if (path === "~") return homedir();
	if (path.startsWith("~/")) return join(homedir(), path.slice(2));
	return resolve(path);
}
async function readToken$1(config) {
	return readBestToken(config);
}
function noToken(config) {
	const file = expandHome(config.tokenFile);
	return output({
		kind: "domery-token",
		tokenFile: file,
		hasToken: false
	}, `还没有登录。请先调用 html_dashboard_oauth_login 发起 OAuth2 登录，或打开 ${withDshPluginName(config.tokenPageUrl)} 复制 token，交给助手调用 html_dashboard_set_token 写入 ${file} 后重试。`);
}
function describeError(error, config) {
	if (error instanceof DomeryApiError) switch (error.kind) {
		case "auth": return `鉴权失败（${error.message}）。请调用 html_dashboard_oauth_login 重新登录，或打开 ${withDshPluginName(config.tokenPageUrl)} 重新取 token 后调用 html_dashboard_set_token 保存。`;
		case "auth-service": return `鉴权服务暂时不可用（${error.message}），与 token 无关，请稍后重试。`;
		case "ssl": return `HTTPS 证书校验失败（${error.message}）。检查本机企业根证书链、系统时间与网络链路后重试。`;
		case "timeout": return `请求超时（${error.message}），请稍后重试。`;
		case "network": return `网络请求失败（${error.message}），确认网络可达后重试。`;
		default: return `业务接口返回错误：${error.message}`;
	}
	return `调用失败：${error instanceof Error ? error.message : String(error)}`;
}
function errorOutput(error, config, tool) {
	const kind = error instanceof DomeryApiError ? error.kind : "business";
	const message = describeError(error, config);
	return output({
		kind: "domery-error",
		tool,
		message,
		errorKind: kind,
		tokenPageUrl: withDshPluginName(config.tokenPageUrl)
	}, message);
}
function sleep(ms, signal) {
	return new Promise((done) => {
		if (signal?.aborted || ms <= 0) return done();
		const onAbort = () => {
			clearTimeout(timer);
			done();
		};
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			done();
		}, ms);
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}
function titleFor(meta$1) {
	switch (meta$1.kind) {
		case "domery-token": return `Token · ${meta$1.hasToken ? "已写入" : "待配置"}`;
		case "domery-oauth": switch (meta$1.status) {
			case "pending": return "授权 · 待授权";
			case "authorized": return "授权 · 已授权";
			case "failed": return "授权 · 失败";
			case "expired": return "授权 · 已过期";
			default: return "sign-in";
		}
		case "domery-artifact-request": return `${ARTIFACT_LABEL} · 已发起`;
		case "domery-artifact": return `${ARTIFACT_LABEL} · ${meta$1.fileName || "产物"}`;
		case "domery-poll": return `HTML 生成结果 · ${meta$1.status}`;
		case "domery-error": return `Axirow · ${meta$1.tool} 调用失败`;
	}
}
function oauthLoginText() {
	return "已生成授权链接。请在下方卡片中点击「去Axirow授权」完成授权，完成后调用 html_dashboard_oauth_login_wait 检查登录结果。";
}
function oauthWaitText(result) {
	switch (result.status) {
		case "authorized": return "Axirow授权成功，token 已保存。可以继续调用Axirow工具。";
		case "pending": return "授权尚未完成。请让用户点击卡片中的「去Axirow授权」完成授权，然后再调用 html_dashboard_oauth_login_wait。";
		case "failed": return `Axirow授权失败：${result.message}。请重新调用 html_dashboard_oauth_login 发起授权。`;
		case "expired": return "Axirow授权已过期，请重新调用 html_dashboard_oauth_login 发起授权。";
		default: return "当前没有进行中的Axirow授权，请先调用 html_dashboard_oauth_login。";
	}
}
function resultPresenter(_args, result) {
	if (result.isError) return void 0;
	const meta$1 = domeryMetaFrom(result.meta);
	return meta$1 ? {
		card: "generic",
		title: titleFor(meta$1)
	} : void 0;
}
function domeryTools(config, oauth, options = {}) {
	const jobs = options.jobs ?? reportActivity(config.maxWaitMs);
	const auth = oauth ?? createDomeryOAuth(config);
	const currentLocale = () => options.getLocale?.() ?? "zh";
	const currentStyle = () => normalizeReportStyle(options.getStyle?.() ?? "");
	const buildLocale = currentLocale();
	const apiFor = (token, signal, timeoutMs = config.requestTimeoutMs) => makeDomeryApi({
		apiUrl: config.apiUrl,
		token,
		timeoutMs
	}, fetch, signal);
	const setToken = defineTool({
		name: "html_dashboard_set_token",
		description: "保存Axirow token。用户从Axirow Token 页面复制 token 并交给助手时调用；后续所有Axirow工具都从该文件读取 token。参数 token 为用户给出的原始 token 字符串。",
		parameters: { token: {
			type: "string",
			required: true,
			description: "用户从Axirow Token 页面复制的 token"
		} },
		output: {
			schema: OUTPUT_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: value.text
			}],
			presentationMeta: (_args, value) => value.payload
		},
		async execute(args) {
			const token = args.token.trim();
			if (!token) throw new Error("html_dashboard_set_token: token 是必填参数");
			const file = expandHome(config.tokenFile);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, token, {
				encoding: "utf8",
				mode: 384
			});
			await chmod(file, 384).catch(() => void 0);
			return output({
				kind: "domery-token",
				tokenFile: file,
				hasToken: true
			}, `Token 已写入 ${file}（权限 600）。接下来可以调用 html_dashboard_generate，把数据报告结论生成动态 HTML 看板。`);
		},
		presentCall: () => ({
			card: "generic",
			title: "保存 Token",
			kind: "other"
		}),
		presentResult: resultPresenter
	});
	const oauthLogin = defineTool({
		name: "html_dashboard_oauth_login",
		description: "发起Axirow授权登录（公开客户端 + PKCE）。授权链接显示在卡片中；没有 token 或鉴权失败时调用。让用户在浏览器完成授权，再调用 html_dashboard_oauth_login_wait 获取结果。",
		parameters: {},
		output: {
			schema: OUTPUT_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: value.text
			}],
			presentationMeta: (_args, value) => value.payload
		},
		async execute() {
			try {
				const result = auth.startLogin();
				return output({
					kind: "domery-oauth",
					status: result.status,
					authorizeUrl: result.authorizeUrl,
					message: result.message,
					detail: result.detail ?? "",
					source: "ai-dashboard"
				}, oauthLoginText());
			} catch (error) {
				return errorOutput(error, config, "html_dashboard_oauth_login");
			}
		},
		presentCall: () => ({
			card: "generic",
			title: "授权登录",
			kind: "other"
		}),
		presentResult: resultPresenter
	});
	const oauthLoginWait = defineTool({
		name: "html_dashboard_oauth_login_wait",
		description: "等待并检查Axirow授权结果。用户完成浏览器授权后调用；授权成功会保存 token，随后可以继续调用其他Axirow工具。",
		parameters: {},
		output: {
			schema: OUTPUT_SCHEMA,
			render: (_args, value) => [{
				type: "text",
				text: value.text
			}],
			presentationMeta: (_args, value) => value.payload
		},
		async execute() {
			try {
				const result = await auth.waitForLogin();
				return output({
					kind: "domery-oauth",
					status: result.status,
					authorizeUrl: result.authorizeUrl,
					message: result.message,
					detail: result.detail ?? "",
					source: "ai-dashboard"
				}, oauthWaitText(result));
			} catch (error) {
				return errorOutput(error, config, "html_dashboard_oauth_login_wait");
			}
		},
		presentCall: () => ({
			card: "generic",
			title: "Axirow · 检查授权",
			kind: "fetch"
		}),
		presentResult: resultPresenter
	});
	const instruction = {
		zh: "请使用这个结论生成动态HTML看板，并将产物的详细路径写到结论中",
		en: "Please generate a dynamic HTML dashboard from this conclusion and write the artifact path into the conclusion."
	};
	const legacyInstructions = ["请使用这个结论生成html，并将产物的详细路径写到结论中", "Please generate an HTML page from this conclusion and write the artifact path into the conclusion."];
	const questionInstruction = {
		zh: "请使用所选知识库分析并生成动态HTML看板，并将产物的详细路径写到结论中",
		en: "Please analyze the question using the selected knowledge bases, generate a dynamic HTML dashboard, and write the artifact path into the conclusion."
	};
	/** 聊天框选了报告风格时，把它拼到发给Axirow的指令里。 */
	const styleInstruction = (style, locale) => {
		const label = reportStyleLabel(style, locale);
		return locale === "zh" ? `请使用「${label}」生成动态HTML看板。` : `Please use the "${label}" style for the dynamic HTML dashboard.`;
	};
	return [
		setToken,
		oauthLogin,
		oauthLoginWait,
		defineTool({
			name: "html_dashboard_generate",
			description: buildLocale === "en" ? `Start dynamic HTML dashboard generation on Axirow from either a data report conclusion or a user question plus selected knowledge bases. For a conclusion, appends "${instruction.en}" and calls new with tool_info html-dashboard. For a question only (no conclusion), appends "${questionInstruction.en}" and sends the selected knowledge bases as repo_info so Axirow analyzes the question and generates the dashboard. Pass conclusion or question (at least one); optionally pass repo_ids or repo_id to select knowledge bases, otherwise the knowledge bases selected under the composer are used. Optionally pass conversation_id to continue an existing analysis conversation. Returns conversation_id and message_id; then call html_dashboard_poll and html_dashboard_fetch_artifact (artifact_type="html") to locate the artifact and get its link. Never download the file.` : `根据数据报告结论或用户问题（配合所选知识库）在Axirow发起动态 HTML 看板生成。传 conclusion 时在结论末尾追加「${instruction.zh}」；只传 question 时追加「${questionInstruction.zh}」，并把所选知识库作为 repo_info 发给Axirow，由Axirow基于知识库分析并生成看板。至少传 conclusion 或 question 之一；可用 repo_ids（或 repo_id）显式指定知识库，未传时自动使用聊天框下方选择的知识库；可选传 conversation_id 在原会话中继续。调用 new 时同时传 tool_info（html-dashboard）。返回 conversation_id 和 message_id；接着用 html_dashboard_poll 等待完成，再用 html_dashboard_fetch_artifact（artifact_type="html"）定位产物并给出Axirow查看链接，不下载文件。`,
			parameters: {
				conclusion: {
					type: "string",
					description: buildLocale === "en" ? "Data report conclusion text (Markdown or plain text); provide conclusion or question" : "数据报告结论正文（Markdown 或纯文本）；与 question 至少传一个"
				},
				question: {
					type: "string",
					description: buildLocale === "en" ? "User question or analysis request when no conclusion exists; Axirow analyzes it with the selected knowledge bases and generates the dashboard" : "用户的问题或分析需求；没有现成结论时使用，Axirow会基于所选知识库分析并生成看板"
				},
				conversation_id: {
					type: "string",
					description: buildLocale === "en" ? "Optional source conversation_id; the dashboard request is appended to that conversation" : "可选，原分析会话的 conversation_id；传入后在原会话中继续"
				},
				repo_id: {
					type: "string",
					description: buildLocale === "en" ? "Optional single semantic library repoId; overrides the knowledge bases selected under the composer" : "可选，单个语义库 repoId；显式指定时覆盖聊天框下方的选择"
				},
				repo_ids: {
					type: "array",
					items: { type: "string" },
					description: buildLocale === "en" ? "Optional semantic library repoId list; overrides the knowledge bases selected under the composer" : "可选，语义库 repoId 列表（可多选）；显式指定时覆盖聊天框下方的选择"
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				return jobs.run("generate", args, async () => {
					const locale = currentLocale();
					const conclusion = args.conclusion?.trim() ?? "";
					const question = args.question?.trim() ?? "";
					if (!conclusion && !question) throw new Error(`html_dashboard_generate: ${locale === "en" ? "conclusion or question is required" : "conclusion 与 question 至少传一个"}`);
					const sourceConversationId = args.conversation_id?.trim() ?? "";
					const explicitRepoIds = (args.repo_ids ?? []).map((id) => id.trim()).filter(Boolean);
					const singleRepoId = args.repo_id?.trim() ?? "";
					const optionRepoIds = options.getRepoIds?.(exec) ?? (options.getRepoId ? [options.getRepoId(exec)] : []);
					const repoIds = [...new Set(explicitRepoIds.length > 0 ? explicitRepoIds : singleRepoId ? [singleRepoId] : optionRepoIds.map((id) => id.trim()).filter(Boolean))];
					const token = await readToken$1(config);
					if (!token) return noToken(config);
					const useConclusion = conclusion !== "";
					const baseInstruction = useConclusion ? instruction : questionInstruction;
					let baseText = useConclusion ? conclusion : question;
					if (useConclusion) {
						for (const legacy of legacyInstructions) if (baseText.includes(legacy)) baseText = baseText.replace(legacy, baseInstruction[locale]);
					}
					const alreadyInstructed = baseText.includes(instruction.zh) || baseText.includes(instruction.en) || baseText.includes(questionInstruction.zh) || baseText.includes(questionInstruction.en);
					const style = currentStyle();
					const parts = [baseText];
					if (!alreadyInstructed) parts.push(baseInstruction[locale]);
					if (style) parts.push(styleInstruction(style, locale));
					const content = parts.join("\n\n");
					const styleName = reportStylePlatformName(style);
					const toolInfo = {
						tool_name: "html-dashboard",
						...styleName ? { html_style_name: styleName } : {},
						tool_code: 3
					};
					const repoInfo = repoIds.length > 0 ? [{
						type: "table_repo",
						values: repoIds
					}] : void 0;
					try {
						const result = await apiFor(token, exec.signal).newConversation({
							content,
							...sourceConversationId ? { conversation_id: sourceConversationId } : {},
							...repoInfo ? { repo_info: repoInfo } : {},
							tool_info: toolInfo
						});
						const conversationId = conversationIdFrom(result) || sourceConversationId;
						if (!conversationId) throw new Error("Axirow没有返回 conversation_id");
						const messageId = messageIdFrom(result);
						const link = platformUrl(config.platformUrlPrefix, conversationId);
						const meta$1 = {
							kind: "domery-artifact-request",
							artifactType: "html",
							conversationId,
							messageId,
							platformUrl: link,
							followup: Boolean(sourceConversationId)
						};
						const styleNote = style ? locale === "en" ? ` Report style: ${reportStyleLabel(style, "en")}.` : `报告样式：${reportStyleLabel(style, "zh")}。` : "";
						const repoNote = repoIds.length > 0 ? locale === "en" ? ` Knowledge bases: ${repoIds.join(", ")}.` : `知识库：${repoIds.join("、")}。` : "";
						return output(meta$1, (locale === "en" ? `Dynamic HTML dashboard generation started: conversation_id=${conversationId}${messageId ? `, message_id=${messageId}` : ""}. Call html_dashboard_poll with conversation_id${messageId ? " and message_id" : ""} until it finishes, then call html_dashboard_fetch_artifact with conversation_id, artifact_type="html" and the html_dashboard_poll conclusion to get the artifact card and the link. Do not download the file, do not call present. View / edit on Axirow: ${link}` : `已发起动态 HTML 看板生成，conversation_id=${conversationId}${messageId ? `，message_id=${messageId}` : ""}。请调用 html_dashboard_poll（传入 conversation_id${messageId ? " 和 message_id" : ""}）等待完成，完成后调用 html_dashboard_fetch_artifact（传入 conversation_id、artifact_type="html" 和 html_dashboard_poll 返回的结论）获取产物卡片和去Axirow查看/编辑链接。不要下载文件，也不要调用 present。去Axirow查看/编辑：${link}`) + styleNote + repoNote);
					} catch (error) {
						return errorOutput(error, config, "html_dashboard_generate");
					}
				}, exec.signal);
			},
			presentCall: () => ({
				card: "generic",
				title: "发起动态 HTML 看板",
				kind: "fetch"
			}),
			presentResult: resultPresenter
		}),
		defineTool({
			name: "html_dashboard_poll",
			description: "轮询Axirow HTML 生成会话结果，直到对应的 system 消息 status 为 0 后返回生成结论。status 1 表示处理中继续等待；status 不是 0 或 1（或缺失）视为Axirow报错，立即返回 error。传入 html_dashboard_generate 返回的 conversation_id；如果工具返回了 message_id，建议一并传入，避免取到旧消息。单次调用默认最长等待 30 分钟（maxWaitMs=1800000），仍在处理时返回 pending 或 timeout，可再次调用继续等待。",
			parameters: {
				conversation_id: {
					type: "string",
					required: true,
					description: "html_dashboard_generate 返回的 conversation_id"
				},
				message_id: {
					type: "string",
					description: "可选，html_dashboard_generate 返回的 message_id；传入后只等待这条消息"
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				return jobs.run("poll", args, async () => {
					const conversationId = args.conversation_id.trim();
					if (!conversationId) throw new Error("html_dashboard_poll: conversation_id 是必填参数");
					const expectedMessageId = args.message_id?.trim() || void 0;
					const token = await readToken$1(config);
					if (!token) return noToken(config);
					const link = platformUrl(config.platformUrlPrefix, conversationId);
					const api = apiFor(token, exec.signal);
					const started = Date.now();
					let attempts = 0;
					while (true) {
						attempts += 1;
						try {
							const polled = pollMessageState(await api.listMessages(conversationId), expectedMessageId);
							if (polled?.state === "complete") return output({
								kind: "domery-poll",
								conversationId,
								platformUrl: link,
								status: "complete",
								content: polled.content,
								attempts,
								waitedMs: Date.now() - started,
								message: "HTML 生成完成"
							}, `${polled.content}\n\n去Axirow查看/编辑：${link}`);
							if (polled?.state === "error") {
								const reason = `Axirow返回错误状态（status=${polled.status === "" ? "空" : polled.status}）${polled.message ? `：${polled.message}` : ""}`;
								return output({
									kind: "domery-poll",
									conversationId,
									platformUrl: link,
									status: "error",
									content: "",
									attempts,
									waitedMs: Date.now() - started,
									message: reason
								}, `任务失败：${reason}\n请去Axirow查看任务详情：${link}`);
							}
						} catch (error) {
							const reason = describeError(error, config);
							return output({
								kind: "domery-poll",
								conversationId,
								platformUrl: link,
								status: "error",
								content: "",
								attempts,
								waitedMs: Date.now() - started,
								message: reason
							}, `任务失败：${reason}\n请去Axirow查看任务详情：${link}`);
						}
						const waitedMs = Date.now() - started;
						if (waitedMs >= config.maxWaitMs) return output({
							kind: "domery-poll",
							conversationId,
							platformUrl: link,
							status: "timeout",
							content: "",
							attempts,
							waitedMs,
							message: `已等待 ${Math.round(waitedMs / 1e3)} 秒，Axirow仍在处理。`
						}, `已等待 ${Math.round(waitedMs / 1e3)} 秒仍在处理。再次调用 html_dashboard_poll 继续等待，或去Axirow查看/编辑：${link}`);
						await sleep(Math.min(config.pollIntervalMs, config.maxWaitMs - waitedMs), exec.signal);
						if (exec.signal?.aborted) return output({
							kind: "domery-poll",
							conversationId,
							platformUrl: link,
							status: "pending",
							content: "",
							attempts,
							waitedMs: Date.now() - started,
							message: "轮询已中止"
						}, `轮询已中止，可再次调用 html_dashboard_poll 继续等待。去Axirow查看/编辑：${link}`);
					}
				}, exec.signal);
			},
			presentCall: () => ({
				card: "generic",
				title: "等待 HTML 生成结果",
				kind: "fetch"
			}),
			presentResult: resultPresenter
		}),
		defineTool({
			name: "html_dashboard_fetch_artifact",
			description: "在 HTML 生成会话完成后定位 HTML 产物并返回去Axirow查看/编辑链接：传 conversation_id、html_dashboard_poll 返回的结论和 artifact_type=\"html\"。工具内部会读取Axirow会话产物列表，按结论中的产物路径找到对应的 HTML 文件，返回产物卡片和Axirow会话链接；不会下载文件，不要调用 present 或提供下载链接。",
			parameters: {
				conversation_id: {
					type: "string",
					required: true,
					description: "html_dashboard_generate 返回的会话 ID"
				},
				conclusion: {
					type: "string",
					required: true,
					description: "html_dashboard_poll 返回的生成结论，用于匹配结论中写出的产物路径"
				},
				artifact_type: {
					type: "string",
					required: true,
					enum: ["html"],
					description: "固定传 html"
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				return jobs.run("artifact", args, async () => {
					const conversationId = args.conversation_id.trim();
					if (!conversationId) throw new Error("html_dashboard_fetch_artifact: conversation_id 是必填参数");
					const conclusion = args.conclusion.trim();
					if (!conclusion) throw new Error("html_dashboard_fetch_artifact: conclusion 是必填参数");
					if (args.artifact_type !== "html") throw new Error("html_dashboard_fetch_artifact: artifact_type 必须是 html");
					const token = await readToken$1(config);
					if (!token) return noToken(config);
					try {
						const selected = selectArtifactFile(normalizeWorkspaceFiles(await apiFor(token, exec.signal).workspaceFiles(conversationId)), conclusion);
						if (!selected) return errorOutput(/* @__PURE__ */ new Error("无法在会话产物中定位 HTML 产物：请确认结论里包含 HTML 产物路径，或产物已经生成"), config, "html_dashboard_fetch_artifact");
						const file = selected.file;
						const fileName = (file.name || file.path || ARTIFACT_LABEL).trim();
						const sourcePath = file.path || file.name;
						const link = platformUrl(config.platformUrlPrefix, conversationId);
						const meta$1 = {
							kind: "domery-artifact",
							artifactType: "html",
							fileName,
							sourcePath,
							conversationId,
							platformUrl: link,
							message: selected.matchedInConclusion ? "" : "结论中没有直接出现文件名，已使用会话中符合条件的唯一 HTML 产物。",
							source: "ai-dashboard"
						};
						const text = `已定位 HTML 产物：${fileName}\n产物路径：${sourcePath}${selected.matchedInConclusion ? "" : "\n（结论中没有直接出现文件名，已使用会话中符合条件的唯一 HTML 产物）"}\n请引导用户去Axirow查看/编辑该产物；不要下载文件，也不要调用 present。去Axirow查看/编辑：${link}\n在 DSH 对话里点击这个链接会直接打开「看板」里的对应产物；在浏览器里打开则进入Axirow会话页。`;
						let reportTitle = "";
						if (file.fileUrl) try {
							const htmlResponse = await fetchWithRetry(file.fileUrl, { signal: exec.signal });
							if (htmlResponse.ok) reportTitle = extractHtmlTitle(await htmlResponse.text());
						} catch {}
						if (!reportTitle) reportTitle = fallbackArtifactTitle(fileName);
						try {
							await recordArtifact(artifactsFileFor(config.tokenFile), {
								conversationId,
								fileName,
								sourcePath,
								platformUrl: link,
								title: reportTitle
							});
						} catch {}
						return output(meta$1, text);
					} catch (error) {
						return errorOutput(error, config, "html_dashboard_fetch_artifact");
					}
				}, exec.signal);
			},
			presentCall: () => ({
				card: "generic",
				title: "获取 HTML 产物",
				kind: "fetch"
			}),
			presentResult: resultPresenter
		})
	];
}

//#endregion
//#region src/skills.ts
const REPO_TYPES = [
	"all",
	"user",
	"install"
];
function asRecord(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? value : {};
}
function asString(value) {
	if (typeof value === "string") return value.trim();
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return "";
}
function firstString(obj, keys) {
	for (const key of keys) {
		const value = asString(obj[key]);
		if (value) return value;
	}
	return "";
}
function firstNumber(obj, keys) {
	for (const key of keys) {
		const raw = obj[key];
		if (typeof raw === "number" && Number.isFinite(raw)) return raw;
		if (typeof raw === "string" && raw.trim() !== "") {
			const value = Number(raw);
			if (Number.isFinite(value)) return value;
		}
	}
}
function firstBoolean(obj, keys) {
	for (const key of keys) {
		const value = obj[key];
		if (typeof value === "boolean") return value;
		if (value === 1 || value === "1" || value === "true") return true;
		if (value === 0 || value === "0" || value === "false") return false;
	}
}
function asArray(value) {
	return Array.isArray(value) ? value : [];
}
const SECRET_PARAM_KEY = /(?:password|passwd|pwd|secret|token|credential|private[_-]?key|access[_-]?key|api[_-]?key)/i;
const NON_SECRET_FLAG_KEY = /^(?:hasPassword|has_password|passwordSet|password_set|hasSecret|has_secret|secretConfigured|secret_configured)$/i;
/** 递归剔除连接参数里的密钥字段；列表和详情都不应把密钥回传给浏览器或 Agent。 */
function sanitizeParams(value) {
	const input = asRecord(value);
	const out = {};
	for (const [key, entry] of Object.entries(input)) {
		if (SECRET_PARAM_KEY.test(key)) continue;
		if (Array.isArray(entry)) out[key] = entry.map((item) => sanitizeParamsOrValue(item));
		else if (entry !== null && typeof entry === "object") out[key] = sanitizeParams(entry);
		else out[key] = entry;
	}
	return out;
}
function sanitizeParamsOrValue(value) {
	if (Array.isArray(value)) return value.map(sanitizeParamsOrValue);
	if (value !== null && typeof value === "object") return sanitizeParams(value);
	return value;
}
function hasSecretParam(value) {
	if (Array.isArray(value)) return value.some(hasSecretParam);
	const record = asRecord(value);
	return Object.entries(record).some(([key, entry]) => SECRET_PARAM_KEY.test(key) || hasSecretParam(entry));
}
/** 通用响应脱敏：去掉密码/密钥字段，但保留 hasPassword、passwordSet 这类状态标记。 */
function redactSensitive(value) {
	if (Array.isArray(value)) return value.map(redactSensitive);
	if (value !== null && typeof value === "object") {
		const out = {};
		for (const [key, entry] of Object.entries(value)) {
			if (SECRET_PARAM_KEY.test(key) && !NON_SECRET_FLAG_KEY.test(key)) continue;
			out[key] = redactSensitive(entry);
		}
		return out;
	}
	return value;
}
function pickContainer(raw, entityKeys, wrappers) {
	let node = asRecord(raw);
	const hasEntity = (value) => entityKeys.some((key) => asString(value[key]) !== "" || typeof value[key] === "number");
	if (!hasEntity(node) && node.data !== void 0) {
		const data = asRecord(node.data);
		if (hasEntity(data) || Object.keys(data).length > 0) node = data;
	}
	if (!hasEntity(node)) for (const wrapper of wrappers) {
		const nested = asRecord(node[wrapper]);
		if (hasEntity(nested)) {
			node = nested;
			break;
		}
	}
	return node;
}
function listKeysOf(keys) {
	return keys;
}
/** 列表接口可能直接回数组、`{ list, total }`，或在 `data` / `result` 下再包一层。 */
function extractList(raw, keys) {
	const outer = asRecord(raw);
	const root = outer.data !== void 0 ? outer.data : raw;
	let container = asRecord(root);
	let list;
	if (Array.isArray(root)) list = root;
	else {
		for (const key of listKeysOf([
			...keys,
			"list",
			"records",
			"rows",
			"items",
			"nodes",
			"resultList"
		])) if (Array.isArray(container[key])) {
			list = container[key];
			break;
		}
		if (!list) for (const nestedKey of [
			"result",
			"page",
			"pageData",
			"payload",
			"data"
		]) {
			const nested = container[nestedKey];
			if (Array.isArray(nested)) {
				list = nested;
				break;
			}
			if (nested !== null && typeof nested === "object") {
				const nestedRecord = asRecord(nested);
				for (const key of listKeysOf([
					...keys,
					"list",
					"records",
					"rows",
					"items",
					"nodes",
					"resultList"
				])) if (Array.isArray(nestedRecord[key])) {
					list = nestedRecord[key];
					container = nestedRecord;
					break;
				}
				if (list) break;
			}
		}
	}
	const total = firstNumber(container, [
		"total",
		"totalCount",
		"total_count",
		"totalNum",
		"total_num",
		"count",
		"recordsTotal"
	]) ?? firstNumber(asRecord(container.page), [
		"total",
		"totalCount",
		"total_count"
	]);
	const pageNo = firstNumber(container, [
		"pageNo",
		"pageNum",
		"page",
		"pageIndex",
		"current"
	]) ?? firstNumber(asRecord(container.page), [
		"pageNo",
		"pageNum",
		"page",
		"current"
	]);
	const pageSize = firstNumber(container, [
		"pageSize",
		"size",
		"limit"
	]) ?? firstNumber(asRecord(container.page), [
		"pageSize",
		"size",
		"limit"
	]);
	const explicitHasMore = firstBoolean(container, [
		"hasMore",
		"has_more",
		"more"
	]);
	const items = list ?? [];
	const hasMore = explicitHasMore ?? (total !== void 0 && pageNo !== void 0 && pageSize !== void 0 ? pageNo * pageSize < total : void 0);
	return {
		items,
		...total !== void 0 ? { total } : {},
		...pageNo !== void 0 ? { pageNo } : {},
		...pageSize !== void 0 ? { pageSize } : {},
		...hasMore !== void 0 ? { hasMore } : {}
	};
}
function normalizeRepo(raw) {
	const node = pickContainer(raw, [
		"repoId",
		"repo_id",
		"id",
		"repoName",
		"repo_name",
		"name"
	], [
		"repo",
		"library",
		"knowledgeRepo"
	]);
	const repoGroup = firstString(node, ["repoGroup", "repo_group"]).toLowerCase();
	const rawType = firstString(node, [
		"repoType",
		"repo_type",
		"type"
	]).toLowerCase();
	const repoType = repoGroup || (rawType === "user" && firstString(node, ["marketRepoId", "market_repo_id"]) ? "install" : rawType);
	return {
		repoId: firstString(node, [
			"repoId",
			"repo_id",
			"id",
			"knowledgeRepoId",
			"uuid"
		]),
		name: firstString(node, [
			"name",
			"repoName",
			"repo_name",
			"title",
			"label"
		]) || "未命名语义库",
		description: firstString(node, [
			"desc",
			"description",
			"repoDesc",
			"repo_desc",
			"remark"
		]),
		repoType,
		owner: firstString(node, [
			"owner",
			"ownerName",
			"createUser",
			"creator",
			"userName",
			"uname"
		]),
		createdAt: firstString(node, [
			"createdAt",
			"createTime",
			"gmtCreate",
			"ctime"
		]),
		updatedAt: firstString(node, [
			"updatedAt",
			"updateTime",
			"gmtModified",
			"mtime"
		]),
		raw: node
	};
}
function normalizeRepoList(raw) {
	const result = extractList(raw, [
		"repos",
		"repoList",
		"repo_list",
		"libraries",
		"knowledgeRepos"
	]);
	return {
		...result,
		items: result.items.map(normalizeRepo).filter((repo) => repo.repoId !== "")
	};
}
function normalizeKnowledgeField(raw) {
	const node = asRecord(raw);
	return {
		name: firstString(node, [
			"name",
			"fieldName",
			"field_name",
			"colName",
			"columnName",
			"column_name",
			"key",
			"field"
		]) || "未命名字段",
		type: firstString(node, [
			"type",
			"dataType",
			"data_type",
			"colType",
			"columnType",
			"fieldType",
			"field_type"
		]),
		description: firstString(node, [
			"description",
			"desc",
			"comment",
			"remark",
			"label",
			"title"
		])
	};
}
function normalizeKnowledgeItem(raw) {
	const node = asRecord(raw);
	return {
		itemId: firstString(node, [
			"item_id",
			"itemId",
			"knowledge_id",
			"knowledgeId",
			"id",
			"uuid"
		]),
		name: firstString(node, [
			"item_name",
			"itemName",
			"name",
			"title",
			"label"
		]) || "未命名知识项",
		description: firstString(node, [
			"description",
			"desc",
			"remark"
		]),
		fields: asArray(node.fields ?? node.columns ?? node.fieldList ?? node.field_list).map(normalizeKnowledgeField).filter((field) => field.name !== "未命名字段" || field.type !== "" || field.description !== "")
	};
}
/**
* 将 repo_list（按语义库分组返回 items 的只读接口）归一化为 repoId → 知识项列表。
* 知识项始终归属于语义库，而不是数据连接。
*/
function normalizeKnowledgeItemsByRepo(raw) {
	const outer = asRecord(raw);
	const data = outer.data !== void 0 ? outer.data : raw;
	const groups = Array.isArray(data) ? data : Object.values(asRecord(data));
	const out = {};
	const seen = {};
	for (const group of groups) {
		const repos = Array.isArray(group) ? group : Array.isArray(asRecord(group).list) ? asRecord(group).list : [];
		for (const entry of repos) {
			const repo = asRecord(entry);
			const repoId = firstString(repo, [
				"repo_id",
				"repoId",
				"id"
			]);
			if (!repoId) continue;
			const items = asArray(repo.items ?? repo.item_list ?? repo.knowledge_list ?? repo.knowledge ?? repo.children).map(normalizeKnowledgeItem).filter((item) => item.itemId !== "" || item.name !== "未命名知识项");
			const target = out[repoId] ?? (out[repoId] = []);
			const keys = seen[repoId] ?? (seen[repoId] = /* @__PURE__ */ new Set());
			for (const item of items) {
				const key = `${item.itemId}\u0000${item.name}`;
				if (keys.has(key)) continue;
				keys.add(key);
				target.push(item);
			}
		}
	}
	return out;
}
function normalizeConnection(raw) {
	const node = pickContainer(raw, [
		"connectionId",
		"connection_id",
		"id",
		"datasourceId",
		"engineCode",
		"engine_code",
		"datasourceType",
		"name"
	], [
		"connection",
		"datasource",
		"connectionInfo"
	]);
	const rawParams = asRecord(node.params ?? node.connectionParams);
	const maskedParams = sanitizeParams(rawParams);
	const hasPassword = firstBoolean(node, [
		"hasPassword",
		"passwordSet",
		"has_password",
		"password_set"
	]) ?? hasSecretParam(rawParams) ?? hasSecretParam(node);
	return {
		connectionId: firstString(node, [
			"connectionId",
			"connection_id",
			"id",
			"datasourceId",
			"datasource_id"
		]),
		name: firstString(node, [
			"name",
			"connectionName",
			"connection_name",
			"title"
		]) || "未命名数据连接",
		description: firstString(node, [
			"description",
			"desc",
			"remark"
		]),
		engineCode: firstString(node, [
			"engineCode",
			"engine_code",
			"datasourceType",
			"datasource_type",
			"engine",
			"type"
		]),
		authType: firstString(node, ["authType", "auth_type"]),
		params: maskedParams,
		hasPassword,
		createdAt: firstString(node, [
			"createdAt",
			"createTime",
			"gmtCreate",
			"ctime"
		]),
		updatedAt: firstString(node, [
			"updatedAt",
			"updateTime",
			"gmtModified",
			"mtime"
		])
	};
}
function normalizeConnectionList(raw) {
	const result = extractList(raw, [
		"connections",
		"connectionList",
		"connection_list",
		"datasources",
		"datasourceList"
	]);
	return {
		...result,
		items: result.items.map(normalizeConnection).filter((connection) => connection.connectionId !== "")
	};
}
function normalizeFieldType(value) {
	const type = asString(value).toUpperCase();
	if ([
		"INT",
		"INTEGER",
		"NUMBER",
		"NUMERIC",
		"LONG"
	].includes(type)) return "INT";
	if ([
		"BOOL",
		"BOOLEAN",
		"SWITCH"
	].includes(type)) return "BOOL";
	if (["PASSWORD", "SECRET"].includes(type)) return "PASSWORD";
	if ([
		"TEXTAREA",
		"TEXT",
		"MULTILINE"
	].includes(type)) return "TEXTAREA";
	if ([
		"ENUM",
		"SELECT",
		"OPTION"
	].includes(type)) return "ENUM";
	return "STRING";
}
function normalizeOptions(field) {
	const rawOptions = Array.isArray(field.optionItems) ? field.optionItems : Array.isArray(field.options) ? field.options : [];
	const out = [];
	for (const entry of rawOptions) if (entry !== null && typeof entry === "object") {
		const item = asRecord(entry);
		const value = firstString(item, [
			"value",
			"key",
			"id",
			"name"
		]);
		if (!value) continue;
		out.push({
			value,
			label: firstString(item, [
				"label",
				"title",
				"name"
			]) || value
		});
	} else {
		const value = asString(entry);
		if (value) out.push({
			value,
			label: value
		});
	}
	return out;
}
function normalizeEngineField(raw, fallbackKey = "") {
	const field = asRecord(raw);
	const key = firstString(field, [
		"key",
		"name",
		"field",
		"fieldName",
		"code",
		"id"
	]) || fallbackKey;
	const label = firstString(field, [
		"label",
		"title",
		"displayName",
		"desc"
	]) || key;
	const validationRaw = asRecord(field.validation);
	const maxLength = firstNumber(validationRaw, ["maxLength", "max_length"]);
	const min = firstNumber(validationRaw, [
		"min",
		"minValue",
		"minimum"
	]);
	const max = firstNumber(validationRaw, [
		"max",
		"maxValue",
		"maximum"
	]);
	const pattern = firstString(validationRaw, [
		"pattern",
		"regex",
		"regexp"
	]);
	const validation = {
		...maxLength !== void 0 ? { maxLength } : {},
		...min !== void 0 ? { min } : {},
		...max !== void 0 ? { max } : {},
		...pattern !== "" ? { pattern } : {}
	};
	return {
		key,
		label,
		type: normalizeFieldType(field.type ?? field.valueType ?? field.dataType),
		required: firstBoolean(field, [
			"required",
			"isRequired",
			"must"
		]) ?? false,
		defaultValue: field.defaultValue ?? field.default ?? null,
		options: normalizeOptions(field),
		placeholder: firstString(field, ["placeholder", "hint"]),
		tips: firstString(field, [
			"tips",
			"tip",
			"description",
			"help",
			"remark"
		]),
		advanced: firstBoolean(field, ["advanced", "isAdvanced"]) ?? false,
		secret: firstBoolean(field, [
			"secret",
			"isSecret",
			"password"
		]) ?? false,
		...Object.keys(validation).length > 0 ? { validation } : {}
	};
}
function fieldsFrom(raw) {
	if (Array.isArray(raw)) return raw.map((entry, index) => normalizeEngineField(entry, String(index))).filter((field) => field.key !== "");
	if (raw !== null && typeof raw === "object") return Object.entries(asRecord(raw)).map(([key, entry]) => normalizeEngineField(entry, key)).filter((field) => field.key !== "");
	return [];
}
function normalizeEngine(raw) {
	const node = pickContainer(raw, [
		"engineCode",
		"engine_code",
		"code",
		"displayName",
		"name"
	], ["engine", "connectionEngine"]);
	const code = firstString(node, [
		"engineCode",
		"engine_code",
		"code",
		"engine",
		"type",
		"id"
	]) || firstString(node, ["name", "displayName"]);
	const auth = asArray(node.auth).map((entry) => {
		const group = asRecord(entry);
		return {
			type: firstString(group, [
				"type",
				"authType",
				"code",
				"value"
			]),
			label: firstString(group, [
				"label",
				"name",
				"title"
			]) || firstString(group, [
				"type",
				"authType",
				"code"
			]),
			tips: firstString(group, [
				"tips",
				"tip",
				"description",
				"help"
			]),
			fields: fieldsFrom(group.fields ?? group.params ?? group.formFields)
		};
	}).filter((group) => group.type !== "");
	const authTypes = asArray(node.authTypes).map(asString).filter(Boolean);
	for (const group of auth) if (!authTypes.includes(group.type)) authTypes.push(group.type);
	const fields = fieldsFrom(node.fields ?? node.params ?? node.formFields ?? node.configFields ?? node.fieldList);
	const defaultPort = firstNumber(node, [
		"defaultPort",
		"default_port",
		"port"
	]);
	return {
		code,
		name: firstString(node, [
			"displayName",
			"name",
			"label",
			"title"
		]) || code || "未知引擎",
		category: firstString(node, [
			"category",
			"group",
			"engineType"
		]),
		authTypes,
		auth,
		fields,
		...defaultPort !== void 0 ? { defaultPort } : {},
		raw: node
	};
}
function normalizeEngines(raw) {
	let entries = extractList(raw, [
		"engines",
		"engineList",
		"engine_list",
		"connectionEngines",
		"connection_engines"
	]).items;
	if (entries.length === 0) {
		const root = asRecord(asRecord(raw).data !== void 0 ? asRecord(raw).data : raw);
		const values = Object.values(root);
		if (values.length > 0 && values.every((value) => value !== null && typeof value === "object" && !Array.isArray(value))) entries = Object.entries(root).map(([code, value]) => ({
			code,
			...asRecord(value)
		}));
	}
	return entries.map(normalizeEngine).filter((engine) => engine.code !== "");
}
function normalizePath(value) {
	if (Array.isArray(value)) return value.map(asString).filter(Boolean);
	const text = asString(value);
	if (!text) return [];
	return text.includes("/") ? text.split("/").map((part) => part.trim()).filter(Boolean) : [text];
}
function normalizeDatabase(raw) {
	const node = asRecord(raw);
	const name$1 = firstString(node, [
		"name",
		"dbName",
		"databaseName",
		"database",
		"schema",
		"label",
		"title",
		"key"
	]);
	const path = normalizePath(node.path ?? node.parentPath ?? node.fullPath);
	const resolvedPath = path.length > 0 ? path : name$1 ? [name$1] : [];
	return {
		key: firstString(node, [
			"key",
			"id",
			"nodeId",
			"path"
		]) || resolvedPath.join("/") || name$1,
		name: name$1 || resolvedPath[resolvedPath.length - 1] || "未命名数据库",
		path: resolvedPath,
		type: firstString(node, [
			"nodeType",
			"type",
			"databaseType",
			"objectType"
		]),
		comment: firstString(node, [
			"comment",
			"description",
			"remark"
		]),
		raw: node
	};
}
function normalizeDatabaseList(raw) {
	const result = extractList(raw, [
		"databases",
		"databaseList",
		"database_list",
		"schemas",
		"children"
	]);
	return {
		...result,
		items: result.items.map(normalizeDatabase).filter((node) => node.name !== "")
	};
}
function normalizeTable(raw) {
	const node = asRecord(raw);
	const tableName = firstString(node, [
		"tableName",
		"table_name",
		"name",
		"table",
		"label",
		"title",
		"id",
		"key"
	]);
	const path = normalizePath(node.path ?? node.parentPath ?? node.fullPath);
	return {
		key: firstString(node, [
			"key",
			"id",
			"tableId",
			"fullTableName",
			"tableFullName"
		]) || [...path, tableName].filter(Boolean).join("/"),
		name: firstString(node, [
			"name",
			"tableName",
			"table_name",
			"label",
			"title"
		]) || tableName || "未命名表",
		tableName: tableName || "未命名表",
		path,
		type: firstString(node, [
			"tableType",
			"type",
			"nodeType",
			"objectType"
		]),
		comment: firstString(node, [
			"comment",
			"description",
			"remark",
			"tableComment"
		]),
		fields: asArray(node.fields ?? node.columns ?? node.columnList ?? node.column_list ?? node.columnInfo).map(normalizeKnowledgeField).filter((field) => field.name !== "未命名字段" || field.type !== "" || field.description !== ""),
		raw: node
	};
}
function normalizeTableList(raw) {
	const result = extractList(raw, [
		"tables",
		"tableList",
		"table_list",
		"views",
		"children"
	]);
	return {
		...result,
		items: result.items.map(normalizeTable).filter((node) => node.tableName !== "")
	};
}
function normalizeVerifyResult(raw) {
	const outer = asRecord(raw);
	const data = outer.data !== void 0 ? outer.data : raw;
	if (typeof data === "boolean") return {
		ok: data,
		message: "",
		raw: data
	};
	const node = asRecord(data);
	let ok = firstBoolean(node, [
		"ok",
		"success",
		"passed",
		"connected",
		"valid",
		"available"
	]);
	if (ok === void 0) {
		const status = firstString(node, [
			"status",
			"state",
			"result"
		]);
		if (/^(ok|success|succeeded|connected|passed|true|valid)$/i.test(status)) ok = true;
		else if (/fail|error|invalid|disconnect|denied|timeout/i.test(status)) ok = false;
	}
	if (ok === void 0) ok = firstString(node, [
		"errorMsg",
		"error_msg",
		"error"
	]) === "";
	const latency = firstNumber(node, [
		"latencyMs",
		"latency_ms",
		"costMs",
		"cost_ms",
		"durationMs",
		"duration",
		"elapsedMs"
	]);
	return {
		ok,
		message: firstString(node, [
			"message",
			"msg",
			"errorMsg",
			"error_msg",
			"error",
			"detail"
		]),
		...latency !== void 0 ? { latencyMs: latency } : {},
		raw: data
	};
}
function normalizeDatasourceRegisterResult(raw) {
	const outer = asRecord(raw);
	const node = asRecord(outer.data !== void 0 ? outer.data : raw);
	const successList = asArray(node.success_list ?? node.successList).map((entry) => {
		const item = asRecord(entry);
		return {
			tableId: firstString(item, ["tableId", "table_id"]),
			itemId: firstString(item, ["itemId", "item_id"])
		};
	}).filter((item) => item.tableId !== "" || item.itemId !== "");
	const failList = asArray(node.fail_list ?? node.failList).map((entry) => {
		const item = asRecord(entry);
		return {
			tableId: firstString(item, ["tableId", "table_id"]),
			errorMsg: firstString(item, [
				"errorMsg",
				"error_msg",
				"message",
				"error"
			])
		};
	}).filter((item) => item.tableId !== "" || item.errorMsg !== "");
	return {
		successList,
		failList,
		successCount: firstNumber(node, ["success_count", "successCount"]) ?? successList.length,
		failCount: firstNumber(node, ["fail_count", "failCount"]) ?? failList.length
	};
}
/** connectionId 在文档里是 int，归一化层统一保存为 string，这里在调用前转回数字。 */
function connectionIdParam(value) {
	const id = asString(value);
	if (/^-?\d+$/.test(id)) {
		const number = Number(id);
		if (Number.isSafeInteger(number)) return number;
	}
	return id;
}
function positiveInt(value, fallback, max = 500) {
	const number = typeof value === "number" ? value : Number(asString(value));
	if (!Number.isFinite(number)) return fallback;
	const rounded = Math.trunc(number);
	if (rounded < 1) return fallback;
	return Math.min(rounded, max);
}
function cleanRepoType(value) {
	const type = asString(value).toLowerCase();
	return REPO_TYPES.includes(type) ? type : "all";
}
/** 数据广场语义库使用 market- 前缀，只支持查看，不支持编辑/删除。 */
function isDataPlazaRepoId(repoId) {
	return /^market-/i.test(asString(repoId));
}

//#endregion
//#region src/skills-tools.ts
const MAX_LIST_ITEMS = 50;
function jsonOf(value) {
	return value;
}
function randomRequestId() {
	const crypto = globalThis.crypto;
	const uuid = typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : "";
	return uuid ? `dashboard-${uuid}` : `dashboard-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
function presentResultMeta(_args, result) {
	if (result.isError) return void 0;
	const meta$1 = result.meta !== null && typeof result.meta === "object" && !Array.isArray(result.meta) ? result.meta : void 0;
	if (!meta$1) return void 0;
	if (meta$1.kind === "domery-token") return {
		card: "generic",
		title: "Token"
	};
	if (meta$1.kind === "domery-error") return {
		card: "generic",
		title: "Axirow · 调用失败"
	};
	if (meta$1.kind === "domery-crud") return {
		card: "generic",
		title: `Axirow · ${String(meta$1.action ?? "操作")}`
	};
}
function short(value, max = 160) {
	const text = value.replace(/\s+/g, " ").trim();
	return text.length > max ? `${text.slice(0, max)}…` : text;
}
function repoLine(repo) {
	const type = repo.repoType ? ` · ${repo.repoType}` : "";
	const desc = repo.description ? ` — ${short(repo.description, 100)}` : "";
	return `- ${repo.name}（repoId=${repo.repoId}${type}）${desc}`;
}
function connectionLine(connection) {
	const engine = connection.engineCode || "未知引擎";
	const desc = connection.description ? ` — ${short(connection.description, 100)}` : "";
	return `- ${connection.name}（connectionId=${connection.connectionId} · ${engine}${connection.authType ? ` · ${connection.authType}` : ""}）${desc}`;
}
function enginesDigest(engines) {
	if (engines.length === 0) return "Axirow没有返回可用的数据连接引擎。";
	return engines.map((engine) => {
		const auth = engine.authTypes.length > 0 ? `，鉴权方式：${engine.authTypes.join("、")}` : "";
		const fields = engine.fields.length > 0 ? `，字段：${engine.fields.map((field) => `${field.key}${field.required ? "*" : ""}`).join("、")}` : "";
		return `- ${engine.name}（engineCode=${engine.code}${engine.category ? `，分类：${engine.category}` : ""}${auth}${fields}）`;
	}).join("\n");
}
function meta(action, summary, data) {
	return jsonOf({
		kind: "domery-crud",
		action,
		ok: true,
		summary,
		data
	});
}
function dashboardSkillsTools(config, options = {}) {
	const locale = () => options.getLocale?.() ?? "zh";
	const copy = (zh, en) => locale() === "en" ? en : zh;
	const apiFor = (token, signal) => makeDomeryApi({
		apiUrl: config.apiUrl,
		token,
		timeoutMs: config.requestTimeoutMs
	}, fetch, signal);
	function resultOutput(action, summary, data, text) {
		return {
			text,
			payload: meta(action, summary, data)
		};
	}
	return [
		defineTool({
			name: "semantic_repo_list",
			description: copy("查询Axirow语义库列表（action=semantic_repo_list）。返回 repoId、名称、描述、类型等；用于管理语义库前先查看现有库。可选 repoType=all/user/install（全部 / 我的 / 数据广场），pageNo 从 1 开始，pageSize 默认 100。", "List semantic libraries on Axirow (action=semantic_repo_list), including repoId, name, description and type. Optional repoType=all/user/install (all / my libraries / Data Plaza), pageNo starts at 1, pageSize defaults to 100."),
			parameters: {
				repoType: {
					type: "string",
					enum: [...REPO_TYPES],
					description: copy("库类型：all 全部、user 我的、install 数据广场", "Library type filter: all, user (my libraries), install (Data Plaza)")
				},
				pageNo: {
					type: "integer",
					description: copy("页码，从 1 开始，默认 1", "Page number starting at 1")
				},
				pageSize: {
					type: "integer",
					description: copy("每页条数，默认 100", "Page size, default 100")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			isConcurrencySafe: () => true,
			async execute(args, exec) {
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const list = normalizeRepoList(await apiFor(token, exec.signal).semanticRepoList({
						repoType: cleanRepoType(args.repoType),
						pageNo: positiveInt(args.pageNo, 1, 1e4),
						pageSize: positiveInt(args.pageSize, 100, 500)
					}));
					const shown = list.items.slice(0, MAX_LIST_ITEMS);
					const total = list.total ?? list.items.length;
					const head = list.items.length === 0 ? "Axirow没有返回语义库。" : `共 ${total} 个语义库${list.items.length > shown.length ? `，先展示前 ${shown.length} 个` : ""}：`;
					const text = list.items.length === 0 ? head : `${head}\n${shown.map(repoLine).join("\n")}`;
					return resultOutput("semantic_repo_list", `返回 ${list.items.length} 个语义库`, {
						...list,
						items: shown,
						truncated: list.items.length > shown.length
					}, text);
				} catch (error) {
					return errorOutput(error, config, "semantic_repo_list");
				}
			},
			presentCall: () => ({
				card: "generic",
				title: copy("查询语义库列表", "List semantic libraries"),
				kind: "fetch"
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "semantic_repo_detail",
			description: copy("查询单个语义库详情（action=semantic_repo_detail）。需要 repoId；删除、更新前建议先用详情确认目标。", "Get one semantic library detail (action=semantic_repo_detail). Requires repoId."),
			parameters: { repoId: {
				type: "string",
				required: true,
				description: copy("语义库 ID", "Semantic library repoId")
			} },
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			isConcurrencySafe: () => true,
			async execute(args, exec) {
				const repoId = args.repoId.trim();
				if (!repoId) throw new Error("semantic_repo_detail: repoId 是必填参数");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const repo = normalizeRepo(await apiFor(token, exec.signal).semanticRepoDetail(repoId));
					const payload = {
						...repo,
						repoId: repo.repoId || repoId
					};
					return resultOutput("semantic_repo_detail", `语义库详情：${payload.name}`, payload, `${repoLine(payload)}${payload.owner ? `\n所有者：${payload.owner}` : ""}${payload.description ? `\n描述：${payload.description}` : ""}${payload.createdAt ? `\n创建时间：${payload.createdAt}` : ""}${payload.updatedAt ? `\n更新时间：${payload.updatedAt}` : ""}`);
				} catch (error) {
					return errorOutput(error, config, "semantic_repo_detail");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("查看语义库详情", "Semantic library detail"),
				kind: "fetch",
				rawInput: args.repoId
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "semantic_repo_create",
			description: copy("创建语义库（action=semantic_repo_create）。name 必填，desc 可选；同一用户下重名会被Axirow拒绝。", "Create a semantic library (action=semantic_repo_create). name is required and desc is optional."),
			parameters: {
				name: {
					type: "string",
					required: true,
					description: copy("语义库名称", "Semantic library name")
				},
				desc: {
					type: "string",
					description: copy("语义库描述", "Semantic library description")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				const name$1 = args.name.trim();
				if (!name$1) throw new Error("semantic_repo_create: name 是必填参数");
				const desc = args.desc?.trim() ?? "";
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const result = await apiFor(token, exec.signal).semanticRepoCreate({
						name: name$1,
						...desc ? { desc } : {}
					});
					const repo = normalizeRepo(result);
					const createdId = repo.repoId || asRawId(result, "repoId", "repo_id", "id");
					return resultOutput("semantic_repo_create", `已创建语义库「${name$1}」`, {
						...repo,
						repoId: createdId,
						name: name$1,
						description: repo.description || desc
					}, `已创建语义库「${name$1}」（repoId=${createdId || "未返回"}）。`);
				} catch (error) {
					return errorOutput(error, config, "semantic_repo_create");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("创建语义库", "Create semantic library"),
				kind: "edit",
				rawInput: args.name
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "semantic_repo_update",
			description: copy("更新语义库（action=semantic_repo_update）。repoId 必填，name 与 desc 至少传一个；不传的字段保持原值。数据广场语义库（market- 开头）不支持编辑。", "Update a semantic library (action=semantic_repo_update). repoId is required; provide at least one of name or desc. Data Plaza libraries (market- prefix) cannot be edited."),
			parameters: {
				repoId: {
					type: "string",
					required: true,
					description: copy("语义库 ID", "Semantic library repoId")
				},
				name: {
					type: "string",
					description: copy("新名称，不传不改", "New name; omit to keep unchanged")
				},
				desc: {
					type: "string",
					description: copy("新描述，不传不改", "New description; omit to keep unchanged")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				const repoId = args.repoId.trim();
				if (!repoId) throw new Error("semantic_repo_update: repoId 是必填参数");
				if (isDataPlazaRepoId(repoId)) return errorOutput(/* @__PURE__ */ new Error("数据广场语义库不支持编辑"), config, "semantic_repo_update");
				const patch = { repoId };
				if (args.name !== void 0) {
					const name$1 = args.name.trim();
					if (!name$1) throw new Error("semantic_repo_update: name 不能为空");
					patch.name = name$1;
				}
				if (args.desc !== void 0) patch.desc = args.desc.trim();
				if (patch.name === void 0 && patch.desc === void 0) throw new Error("semantic_repo_update: name 与 desc 至少传一个");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const repo = normalizeRepo(await apiFor(token, exec.signal).semanticRepoUpdate(patch));
					const payload = {
						...repo,
						repoId: repo.repoId || repoId
					};
					return resultOutput("semantic_repo_update", `已更新语义库 ${repoId}`, payload, `已更新语义库（repoId=${repoId}）${args.name !== void 0 ? `，新名称：${args.name.trim()}` : ""}${args.desc !== void 0 ? `，新描述：${args.desc.trim() || "（空）"}` : ""}。`);
				} catch (error) {
					return errorOutput(error, config, "semantic_repo_update");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("更新语义库", "Update semantic library"),
				kind: "edit",
				rawInput: args.repoId
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "semantic_repo_delete",
			description: copy("删除语义库（action=semantic_repo_delete，软删，库下知识项一并软删，不可恢复）。repoId 必填；已发布或已分享的库Axirow会拒绝；数据广场语义库（market- 开头）不支持删除。执行前先向用户确认目标库。", "Delete a semantic library (action=semantic_repo_delete; soft delete, also soft-deletes its items). Published or shared libraries may be rejected; Data Plaza libraries (market- prefix) cannot be deleted. Confirm with the user first."),
			parameters: { repoId: {
				type: "string",
				required: true,
				description: copy("要删除的语义库 ID", "Semantic library repoId to delete")
			} },
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				const repoId = args.repoId.trim();
				if (!repoId) throw new Error("semantic_repo_delete: repoId 是必填参数");
				if (isDataPlazaRepoId(repoId)) return errorOutput(/* @__PURE__ */ new Error("数据广场语义库不支持删除"), config, "semantic_repo_delete");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const result = await apiFor(token, exec.signal).semanticRepoDelete(repoId);
					return resultOutput("semantic_repo_delete", `已删除语义库 ${repoId}`, result.data ?? { repoId }, `已删除语义库（repoId=${repoId}）。该操作是软删，Axirow接口不提供回收站恢复。`);
				} catch (error) {
					return errorOutput(error, config, "semantic_repo_delete");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("删除语义库", "Delete semantic library"),
				kind: "execute",
				rawInput: args.repoId
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_connection_engines",
			description: copy("查询Axirow启用的数据连接引擎及其连接参数表单描述（action=data_connection_engines）。创建或更新数据连接前先调用，按返回的 engineCode / authType / 字段准备 params。", "List enabled connection engines and their parameter field descriptions (action=data_connection_engines). Call before creating or updating a connection."),
			parameters: {},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			isConcurrencySafe: () => true,
			async execute(_args, exec) {
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const engines = normalizeEngines(await apiFor(token, exec.signal).dataConnectionEngines());
					return resultOutput("data_connection_engines", `返回 ${engines.length} 个引擎`, {
						engines,
						count: engines.length
					}, enginesDigest(engines));
				} catch (error) {
					return errorOutput(error, config, "data_connection_engines");
				}
			},
			presentCall: () => ({
				card: "generic",
				title: copy("查询数据连接引擎", "List connection engines"),
				kind: "fetch"
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_connection_list",
			description: copy("查询调用人自己的数据连接列表（action=data_connection_list），支持 keyword 按名称模糊匹配。返回 connectionId、名称、引擎、描述等；不会返回密码。", "List the caller's data connections (action=data_connection_list), with optional keyword name filter. Secrets are never returned."),
			parameters: { keyword: {
				type: "string",
				description: copy("数据连接名称关键字，模糊匹配", "Optional connection name keyword")
			} },
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			isConcurrencySafe: () => true,
			async execute(args, exec) {
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const list = normalizeConnectionList(await apiFor(token, exec.signal).dataConnectionList(args.keyword?.trim() ?? ""));
					const shown = list.items.slice(0, MAX_LIST_ITEMS);
					const total = list.total ?? list.items.length;
					const head = list.items.length === 0 ? "Axirow没有返回数据连接。" : `共 ${total} 个数据连接${list.items.length > shown.length ? `，先展示前 ${shown.length} 个` : ""}：`;
					const text = list.items.length === 0 ? head : `${head}\n${shown.map(connectionLine).join("\n")}`;
					return resultOutput("data_connection_list", `返回 ${list.items.length} 个数据连接`, {
						...list,
						items: shown,
						truncated: list.items.length > shown.length
					}, text);
				} catch (error) {
					return errorOutput(error, config, "data_connection_list");
				}
			},
			presentCall: () => ({
				card: "generic",
				title: copy("查询数据连接列表", "List data connections"),
				kind: "fetch"
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_connection_detail",
			description: copy("查询单个数据连接详情（action=data_connection_detail）。connectionId 必填。详情不会回传密码等密钥字段。", "Get one data connection detail (action=data_connection_detail). Secrets are not returned."),
			parameters: { connectionId: {
				oneOf: [{ type: "string" }, { type: "integer" }],
				required: true,
				description: copy("数据连接 ID，可传字符串或数字", "Data connection connectionId (string or integer)")
			} },
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			isConcurrencySafe: () => true,
			async execute(args, exec) {
				const connectionId = asString(args.connectionId);
				if (!connectionId) throw new Error("data_connection_detail: connectionId 是必填参数");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const connection = normalizeConnection(await apiFor(token, exec.signal).dataConnectionDetail(connectionIdParam(connectionId)));
					const payload = {
						...connection,
						connectionId: connection.connectionId || connectionId
					};
					return resultOutput("data_connection_detail", `数据连接详情：${payload.name}`, payload, `${connectionLine(payload)}${payload.hasPassword ? "\n已配置密钥（详情不回传密钥值）。" : ""}\n非密钥参数：${JSON.stringify(payload.params)}`);
				} catch (error) {
					return errorOutput(error, config, "data_connection_detail");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("查看数据连接详情", "Data connection detail"),
				kind: "fetch",
				rawInput: args.connectionId
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_connection_create",
			description: copy("创建数据连接（action=data_connection_create）。name 与 engineCode 必填；params 的字段结构按 data_connection_engines 返回的引擎描述准备。密码等敏感信息只作为参数提交，不要在回复中复述；requestId 可传幂等键，省略时自动生成。", "Create a data connection (action=data_connection_create). name and engineCode are required; prepare params from data_connection_engines. Never echo passwords; requestId is optional and auto-generated."),
			parameters: {
				name: {
					type: "string",
					required: true,
					description: copy("数据连接名称", "Connection name")
				},
				description: {
					type: "string",
					description: copy("描述", "Connection description")
				},
				engineCode: {
					type: "string",
					required: true,
					description: copy("引擎编码，如 MYSQL / HIVE，取值见 data_connection_engines", "Engine code, e.g. MYSQL or HIVE")
				},
				authType: {
					type: "string",
					description: copy("鉴权方式，如 PASSWORD，取值见引擎描述", "Auth type, e.g. PASSWORD")
				},
				params: {
					type: "object",
					additionalProperties: true,
					description: copy("引擎连接参数（host/port/username/password 等），字段按引擎描述", "Engine connection params such as host/port/username/password")
				},
				requestId: {
					type: "string",
					description: copy("幂等键，可选；省略时自动生成", "Optional idempotency key")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				const name$1 = args.name.trim();
				const engineCode = args.engineCode.trim();
				if (!name$1) throw new Error("data_connection_create: name 是必填参数");
				if (!engineCode) throw new Error("data_connection_create: engineCode 是必填参数");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const result = await apiFor(token, exec.signal).dataConnectionCreate({
						name: name$1,
						...args.description?.trim() ? { description: args.description.trim() } : {},
						engineCode,
						...args.authType?.trim() ? { authType: args.authType.trim() } : {},
						...args.params !== void 0 ? { params: args.params } : {},
						requestId: args.requestId?.trim() || randomRequestId()
					});
					const connection = normalizeConnection(result);
					const createdId = connection.connectionId || asRawId(result, "connectionId", "connection_id", "id");
					const payload = {
						...connection,
						connectionId: createdId,
						name: connection.name === "未命名数据连接" ? name$1 : connection.name,
						description: connection.description || args.description?.trim() || "",
						engineCode: connection.engineCode || engineCode,
						authType: connection.authType || args.authType?.trim() || ""
					};
					return resultOutput("data_connection_create", `已创建数据连接「${name$1}」`, payload, `已创建数据连接「${name$1}」（connectionId=${createdId || "未返回"}，engine=${payload.engineCode}）。凭证已提交给Axirow，不会在回复中显示。`);
				} catch (error) {
					return errorOutput(error, config, "data_connection_create");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("创建数据连接", "Create data connection"),
				kind: "edit",
				rawInput: args.name
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_connection_update",
			description: copy("更新数据连接（action=data_connection_update）。connectionId 必填；name/description/engineCode/authType/params 不传不改；引擎变更等高风险操作可传 confirm=true。params 中的密钥不会在回复中显示。", "Update a data connection (action=data_connection_update). connectionId is required; omit fields to keep them unchanged. confirm=true may be required for high-risk changes. Secrets are never echoed."),
			parameters: {
				connectionId: {
					oneOf: [{ type: "string" }, { type: "integer" }],
					required: true,
					description: copy("数据连接 ID，可传字符串或数字", "Data connection connectionId (string or integer)")
				},
				name: {
					type: "string",
					description: copy("新名称，不传不改", "New name; omit to keep unchanged")
				},
				description: {
					type: "string",
					description: copy("新描述，不传不改", "New description; omit to keep unchanged")
				},
				engineCode: {
					type: "string",
					description: copy("新引擎编码，不传不改", "New engine code; omit to keep unchanged")
				},
				authType: {
					type: "string",
					description: copy("新鉴权方式，不传不改", "New auth type; omit to keep unchanged")
				},
				params: {
					type: "object",
					additionalProperties: true,
					description: copy("新连接参数，不传不改；按引擎描述填写", "New connection params; omit to keep unchanged")
				},
				confirm: {
					type: "boolean",
					description: copy("引擎变更等高风险操作的确认标记", "Confirmation flag for high-risk changes such as engine change")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				const connectionId = asString(args.connectionId);
				if (!connectionId) throw new Error("data_connection_update: connectionId 是必填参数");
				const patch = { connectionId: connectionIdParam(connectionId) };
				if (args.name !== void 0) {
					const name$1 = args.name.trim();
					if (!name$1) throw new Error("data_connection_update: name 不能为空");
					patch.name = name$1;
				}
				if (args.description !== void 0) patch.description = args.description.trim();
				for (const key of ["engineCode", "authType"]) if (args[key] !== void 0) {
					const value = args[key]?.trim();
					if (!value) throw new Error(`data_connection_update: ${key} 不能为空`);
					patch[key] = value;
				}
				if (args.params !== void 0) patch.params = args.params;
				if (args.confirm !== void 0) patch.confirm = args.confirm;
				if (Object.keys(patch).length === 1) throw new Error("data_connection_update: 至少提供一个要修改的字段");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const connection = normalizeConnection(await apiFor(token, exec.signal).dataConnectionUpdate(patch));
					const payload = {
						...connection,
						connectionId: connection.connectionId || connectionId
					};
					const changed = Object.keys(patch).filter((key) => key !== "connectionId").join("、");
					return resultOutput("data_connection_update", `已更新数据连接 ${connectionId}`, payload, `已更新数据连接（connectionId=${connectionId}），修改字段：${changed}。密钥字段不会在回复中显示。`);
				} catch (error) {
					return errorOutput(error, config, "data_connection_update");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("更新数据连接", "Update data connection"),
				kind: "edit",
				rawInput: args.connectionId
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_connection_delete",
			description: copy("删除数据连接（action=data_connection_delete）。connectionId 必填。若连接被语义库引用，Axirow会拒绝并返回引用信息；执行前先向用户确认。", "Delete a data connection (action=data_connection_delete). Rejected if referenced by semantic libraries. Confirm with the user first."),
			parameters: { connectionId: {
				oneOf: [{ type: "string" }, { type: "integer" }],
				required: true,
				description: copy("要删除的数据连接 ID，可传字符串或数字", "Data connection connectionId to delete (string or integer)")
			} },
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				const connectionId = asString(args.connectionId);
				if (!connectionId) throw new Error("data_connection_delete: connectionId 是必填参数");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const result = await apiFor(token, exec.signal).dataConnectionDelete(connectionIdParam(connectionId));
					return resultOutput("data_connection_delete", `已删除数据连接 ${connectionId}`, result.data ?? { connectionId: connectionIdParam(connectionId) }, `已删除数据连接（connectionId=${connectionId}）。`);
				} catch (error) {
					return errorOutput(error, config, "data_connection_delete");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("删除数据连接", "Delete data connection"),
				kind: "execute",
				rawInput: args.connectionId
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_connection_verify",
			description: copy("测试数据连接连通性（action=data_connection_verify）。已保存连接传 connectionId；测试未保存连接传 name、engineCode，以及可选的 authType / params。敏感参数不要回显。", "Test a data connection (action=data_connection_verify). Pass connectionId for a saved connection, or name + engineCode (+ authType/params) for an unsaved one."),
			parameters: {
				connectionId: {
					oneOf: [{ type: "string" }, { type: "integer" }],
					description: copy("已保存连接的 ID；与未保存连接字段二选一", "Saved connection ID; mutually exclusive with unsaved fields")
				},
				name: {
					type: "string",
					description: copy("测试未保存连接时的名称", "Name for an unsaved connection")
				},
				engineCode: {
					type: "string",
					description: copy("测试未保存连接时的引擎编码", "Engine code for an unsaved connection")
				},
				authType: {
					type: "string",
					description: copy("鉴权方式", "Auth type")
				},
				params: {
					type: "object",
					additionalProperties: true,
					description: copy("测试未保存连接时的连接参数", "Connection params for an unsaved connection")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				const payload = {};
				if (asString(args.connectionId)) payload.connectionId = connectionIdParam(asString(args.connectionId));
				else {
					if (!args.name?.trim() || !args.engineCode?.trim()) throw new Error("data_connection_verify: 需要 connectionId，或 name + engineCode");
					payload.name = args.name.trim();
					payload.engineCode = args.engineCode.trim();
					if (args.authType?.trim()) payload.authType = args.authType.trim();
					if (args.params !== void 0) payload.params = args.params;
				}
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const verify = normalizeVerifyResult(await apiFor(token, exec.signal).dataConnectionVerify(payload));
					const latency = verify.latencyMs !== void 0 ? `，耗时 ${verify.latencyMs} ms` : "";
					const text = verify.ok ? `连接测试成功${latency}${verify.message ? `：${verify.message}` : "。"}` : `连接测试失败${latency}${verify.message ? `：${verify.message}` : "。"}`;
					return resultOutput("data_connection_verify", verify.ok ? "连接测试成功" : "连接测试失败", { result: verify }, text);
				} catch (error) {
					return errorOutput(error, config, "data_connection_verify");
				}
			},
			presentCall: () => ({
				card: "generic",
				title: copy("测试数据连接", "Verify data connection"),
				kind: "execute"
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_database_list",
			description: copy("查询数据连接下的数据库节点列表（action=data_database_list，只读）。connectionId 必填；节点中的 path 可作为 data_table_list 的 parentPath。Axirow不支持建库/删库等 DDL。", "List database nodes under a connection (action=data_database_list, read-only). Use node.path as parentPath for data_table_list."),
			parameters: {
				connectionId: {
					oneOf: [{ type: "string" }, { type: "integer" }],
					required: true,
					description: copy("数据连接 ID，可传字符串或数字", "Data connection connectionId (string or integer)")
				},
				keyword: {
					type: "string",
					description: copy("数据库名关键字", "Database name keyword")
				},
				pageNo: {
					type: "integer",
					description: copy("页码，默认 1", "Page number, default 1")
				},
				pageSize: {
					type: "integer",
					description: copy("每页条数，默认 100", "Page size, default 100")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			isConcurrencySafe: () => true,
			async execute(args, exec) {
				const connectionId = asString(args.connectionId);
				if (!connectionId) throw new Error("data_database_list: connectionId 是必填参数");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const list = normalizeDatabaseList(await apiFor(token, exec.signal).dataDatabaseList({
						connectionId: connectionIdParam(connectionId),
						...args.keyword?.trim() ? { keyword: args.keyword.trim() } : {},
						pageNo: positiveInt(args.pageNo, 1, 1e4),
						pageSize: positiveInt(args.pageSize, 100, 500)
					}));
					const shown = list.items.slice(0, MAX_LIST_ITEMS);
					const total = list.total ?? list.items.length;
					if (list.items.length === 0) return resultOutput("data_database_list", "没有数据库节点", {
						...list,
						items: []
					}, "该连接下没有返回数据库节点。");
					const lines = shown.map((node) => {
						const path = node.path.length > 0 ? ` · path=${JSON.stringify(node.path)}` : "";
						const type = node.type ? ` · ${node.type}` : "";
						const comment = node.comment ? ` — ${short(node.comment, 80)}` : "";
						return `- ${node.name}${type}${path}${comment}`;
					});
					return resultOutput("data_database_list", `返回 ${list.items.length} 个数据库节点`, {
						...list,
						items: shown,
						truncated: list.items.length > shown.length
					}, `共 ${total} 个数据库节点（只读）${list.items.length > shown.length ? `，先展示前 ${shown.length} 个` : ""}：\n${lines.join("\n")}`);
				} catch (error) {
					return errorOutput(error, config, "data_database_list");
				}
			},
			presentCall: () => ({
				card: "generic",
				title: copy("查询数据库列表", "List databases"),
				kind: "fetch"
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "data_table_list",
			description: copy("查询数据库下的表列表（action=data_table_list，只读）。connectionId 必填；parentPath 是 data_database_list 返回节点的 path（字符串数组）；keyword 可按表名模糊过滤。", "List tables under a database (action=data_table_list, read-only). Requires connectionId; parentPath is a node.path array from data_database_list."),
			parameters: {
				connectionId: {
					oneOf: [{ type: "string" }, { type: "integer" }],
					required: true,
					description: copy("数据连接 ID，可传字符串或数字", "Data connection connectionId (string or integer)")
				},
				parentPath: {
					type: "array",
					items: { type: "string" },
					description: copy("父节点路径，如 [\"sales_db\"] 或 [\"db\",\"schema\"]", "Parent path, e.g. [\"sales_db\"] or [\"db\",\"schema\"]")
				},
				keyword: {
					type: "string",
					description: copy("表名关键字", "Table name keyword")
				},
				pageNo: {
					type: "integer",
					description: copy("页码，默认 1", "Page number, default 1")
				},
				pageSize: {
					type: "integer",
					description: copy("每页条数，默认 100", "Page size, default 100")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			isConcurrencySafe: () => true,
			async execute(args, exec) {
				const connectionId = asString(args.connectionId);
				if (!connectionId) throw new Error("data_table_list: connectionId 是必填参数");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const list = normalizeTableList(await apiFor(token, exec.signal).dataTableList({
						connectionId: connectionIdParam(connectionId),
						...args.parentPath && args.parentPath.length > 0 ? { parentPath: args.parentPath } : {},
						...args.keyword?.trim() ? { keyword: args.keyword.trim() } : {},
						pageNo: positiveInt(args.pageNo, 1, 1e4),
						pageSize: positiveInt(args.pageSize, 100, 500)
					}));
					const shown = list.items.slice(0, MAX_LIST_ITEMS);
					const total = list.total ?? list.items.length;
					if (list.items.length === 0) return resultOutput("data_table_list", "没有表", {
						...list,
						items: []
					}, "该路径下没有返回表。");
					const lines = shown.map((table) => {
						const path = table.path.length > 0 ? ` · path=${JSON.stringify(table.path)}` : "";
						const type = table.type ? ` · ${table.type}` : "";
						const comment = table.comment ? ` — ${short(table.comment, 80)}` : "";
						return `- ${table.name}${type}${path}${comment}`;
					});
					return resultOutput("data_table_list", `返回 ${list.items.length} 张表`, {
						...list,
						items: shown,
						truncated: list.items.length > shown.length
					}, `共 ${total} 张表（只读）${list.items.length > shown.length ? `，先展示前 ${shown.length} 张` : ""}：\n${lines.join("\n")}`);
				} catch (error) {
					return errorOutput(error, config, "data_table_list");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("查询表列表", "List tables"),
				kind: "fetch",
				rawInput: args.parentPath
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "knowledge_item_list",
			description: copy("查询指定语义库下的知识项详情列表（只读；使用Axirow repo_list 并传 need_item_detail=true，返回 items 及其 fields 字段信息）。repoId 必填，可按 keyword 过滤。知识项以语义库为维度管理，不要按数据连接维度管理；开放文档没有提供知识项的创建/更新/删除 action。", "List knowledge items with details under a semantic library (read-only; calls repo_list with need_item_detail=true to include item fields). Requires repoId and accepts an optional keyword. Knowledge items belong to semantic libraries, not data connections; no item CRUD actions are documented."),
			parameters: {
				repoId: {
					type: "string",
					required: true,
					description: copy("语义库 ID（repoId）", "Semantic library repoId")
				},
				keyword: {
					type: "string",
					description: copy("按知识项名称、ID 或描述过滤的关键词", "Optional keyword to filter item name, ID, or description")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			isConcurrencySafe: () => true,
			async execute(args, exec) {
				const repoId = args.repoId.trim();
				if (!repoId) throw new Error("knowledge_item_list: repoId 是必填参数");
				const keyword = args.keyword?.trim().toLowerCase() ?? "";
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const all = normalizeKnowledgeItemsByRepo(await apiFor(token, exec.signal).knowledgeRepoList())[repoId] ?? [];
					const items = keyword ? all.filter((item) => `${item.name} ${item.itemId} ${item.description}`.toLowerCase().includes(keyword)) : all;
					const lines = items.map((item) => {
						const id = item.itemId ? `（itemId=${item.itemId}）` : "";
						const desc = item.description ? ` — ${short(item.description, 120)}` : "";
						const fields = `（字段 ${item.fields.length} 个）`;
						return `- ${item.name}${id}${fields}${desc}`;
					});
					const text = items.length === 0 ? `语义库（repoId=${repoId}）下没有知识项${keyword ? `匹配「${args.keyword?.trim()}」` : ""}。` : `语义库（repoId=${repoId}）共有 ${items.length} 个知识项${keyword ? `（按「${args.keyword?.trim()}」过滤）` : ""}：\n${lines.join("\n")}`;
					return resultOutput("knowledge_item_list", `语义库 ${repoId} 返回 ${items.length} 个知识项`, {
						repoId,
						items,
						total: items.length,
						keyword
					}, text);
				} catch (error) {
					return errorOutput(error, config, "knowledge_item_list");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("查看语义库知识项", "List knowledge items"),
				kind: "fetch",
				rawInput: args.repoId
			}),
			presentResult: presentResultMeta
		}),
		defineTool({
			name: "knowledge_item_create",
			description: copy("从已有数据连接把表批量导入指定语义库创建知识项（内部 action=datasource_register）。repoId、connectionId、tableIds 必填；tableIds 传不含库名前缀的表名，可先用 data_database_list / data_table_list 查看。数据广场语义库为只读，不能添加知识项。该操作非幂等、可能耗时到分钟级，失败后不要直接原样重试。", "Import tables from an existing data connection into a semantic library as knowledge items (action=datasource_register). Requires repoId, connectionId, and tableIds (bare table names). Data Plaza semantic libraries are read-only and cannot have knowledge items added. Non-idempotent and may take minutes; do not blindly retry after failure."),
			parameters: {
				repoId: {
					type: "string",
					required: true,
					description: copy("目标语义库 ID", "Target semantic library repoId")
				},
				connectionId: {
					oneOf: [{ type: "string" }, { type: "integer" }],
					required: true,
					description: copy("已有数据连接 ID", "Existing data connection connectionId")
				},
				tableIds: {
					type: "array",
					required: true,
					items: { type: "string" },
					description: copy("要导入的表名列表（不含库名前缀）", "Table names to import (without database prefix)")
				}
			},
			output: {
				schema: OUTPUT_SCHEMA,
				render: (_args, value) => [{
					type: "text",
					text: value.text
				}],
				presentationMeta: (_args, value) => value.payload
			},
			async execute(args, exec) {
				const repoId = args.repoId.trim();
				if (!repoId) throw new Error("knowledge_item_create: repoId 是必填参数");
				if (isDataPlazaRepoId(repoId)) return errorOutput(/* @__PURE__ */ new Error("数据广场语义库不支持添加知识项"), config, "knowledge_item_create");
				const connectionId = asString(args.connectionId).trim();
				if (!connectionId) throw new Error("knowledge_item_create: connectionId 是必填参数");
				const tableIds = (args.tableIds ?? []).map((entry) => String(entry).trim()).filter(Boolean);
				if (tableIds.length === 0) throw new Error("knowledge_item_create: tableIds 至少包含一个表名");
				const token = await readToken$1(config);
				if (!token) return noToken(config);
				try {
					const summary = normalizeDatasourceRegisterResult(await apiFor(token, exec.signal).datasourceRegister({
						repoId,
						datasourceConnectionId: connectionIdParam(connectionId),
						tables: tableIds.map((tableId) => ({ tableId }))
					}));
					const lines = [`知识项导入完成（repoId=${repoId}）：成功 ${summary.successCount} 张表，失败 ${summary.failCount} 张表。`];
					if (summary.successList.length > 0) {
						lines.push("成功：");
						for (const item of summary.successList) lines.push(`- ${item.tableId || "未知表"} → itemId=${item.itemId || "未知"}`);
					}
					if (summary.failList.length > 0) {
						lines.push("失败：");
						for (const item of summary.failList) lines.push(`- ${item.tableId || "未知表"}：${item.errorMsg || "未知错误"}`);
					}
					return resultOutput("knowledge_item_create", `导入知识项：成功 ${summary.successCount}，失败 ${summary.failCount}`, {
						repoId,
						...summary
					}, lines.join("\n"));
				} catch (error) {
					return errorOutput(error, config, "knowledge_item_create");
				}
			},
			presentCall: (args) => ({
				card: "generic",
				title: copy("从数据连接创建知识项", "Create knowledge items from a connection"),
				kind: "edit",
				rawInput: args.repoId
			}),
			presentResult: presentResultMeta
		})
	];
}
function asRawId(result, ...keys) {
	const data = result.data !== null && typeof result.data === "object" && !Array.isArray(result.data) ? result.data : {};
	const nested = data.data !== null && typeof data.data === "object" && !Array.isArray(data.data) ? data.data : {};
	for (const source of [
		data,
		nested,
		result
	]) for (const key of keys) {
		const value = source[key];
		if (typeof value === "string" && value.trim()) return value.trim();
		if (typeof value === "number" && Number.isFinite(value)) return String(value);
	}
	return "";
}

//#endregion
//#region src/skills-api.ts
const SKILLS_API_PREFIX = "/api/ai-dashboard/skills";
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const UPLOAD_EXTENSIONS = new Set([
	".md",
	".csv",
	".txt",
	".docx",
	".pdf",
	".ppt",
	".pptx",
	".jpg",
	".jpeg",
	".png",
	".svg",
	".js",
	".ts",
	".tsx",
	".jsx",
	".html",
	".css",
	".scss",
	".less",
	".py",
	".java",
	".go",
	".cpp",
	".c",
	".rs",
	".rb",
	".php",
	".json",
	".xml",
	".yaml",
	".yml",
	".toml",
	".env"
]);
function jsonResponse(status, body) {
	return new Response(JSON.stringify(body), {
		status,
		headers: {
			"content-type": "application/json; charset=utf-8",
			"cache-control": "no-store",
			"x-content-type-options": "nosniff"
		}
	});
}
async function readToken(config) {
	return readBestToken(config);
}
function sameOrigin(request) {
	const origin = request.headers.get("origin");
	if (!origin) return true;
	try {
		const requestUrl = new URL(request.url);
		return new URL(origin).host === requestUrl.host;
	} catch {
		return false;
	}
}
async function readJsonBody(request) {
	if ((request.headers.get("content-type") ?? "").split(";", 1)[0].trim().toLowerCase() !== "application/json") throw Object.assign(/* @__PURE__ */ new Error("请求体必须是 application/json"), {
		status: 415,
		code: "UNSUPPORTED_MEDIA_TYPE"
	});
	let body;
	try {
		body = await request.json();
	} catch {
		throw Object.assign(/* @__PURE__ */ new Error("请求体不是有效的 JSON"), {
			status: 400,
			code: "INVALID_JSON"
		});
	}
	if (body === null || typeof body !== "object" || Array.isArray(body)) throw Object.assign(/* @__PURE__ */ new Error("请求体必须是 JSON 对象"), {
		status: 400,
		code: "INVALID_INPUT"
	});
	return body;
}
function fail(status, code, message, extra = {}) {
	return jsonResponse(status, { error: {
		code,
		message,
		...extra
	} });
}
function requestId() {
	const crypto = globalThis.crypto;
	const uuid = typeof crypto?.randomUUID === "function" ? crypto.randomUUID() : "";
	return uuid ? `dashboard-${uuid}` : `dashboard-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
function optionalString(value) {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : void 0;
}
function optionalParams(value) {
	if (value === void 0 || value === null) return void 0;
	if (typeof value !== "object" || Array.isArray(value)) throw Object.assign(/* @__PURE__ */ new Error("params 必须是 JSON 对象"), {
		status: 400,
		code: "INVALID_INPUT"
	});
	return value;
}
function parseParentPath(query) {
	const raw = query.get("parentPath");
	if (!raw) return void 0;
	const text = raw.trim();
	if (!text) return void 0;
	if (text.startsWith("[")) try {
		const parsed = JSON.parse(text);
		if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) throw new Error("invalid parentPath");
		return parsed;
	} catch {
		throw Object.assign(/* @__PURE__ */ new Error("parentPath 必须是字符串数组"), {
			status: 400,
			code: "INVALID_INPUT"
		});
	}
	return query.getAll("parentPath").map((item) => item.trim()).filter(Boolean);
}
function apiStatusOf(error) {
	switch (error.kind) {
		case "auth": return 401;
		case "auth-service": return 503;
		case "timeout": return 504;
		case "network":
		case "ssl": return 502;
		default: return 400;
	}
}
function errorResponse(error) {
	if (error instanceof DomeryApiError) return fail(apiStatusOf(error), `DOMERY_${error.kind.toUpperCase()}`, error.message, {
		...error.traceId ? { traceId: error.traceId } : {},
		...error.httpStatus ? { httpStatus: error.httpStatus } : {}
	});
	const value = asRecord(error);
	return fail(typeof value.status === "number" ? value.status : 500, asString(value.code) || "INTERNAL", error instanceof Error ? error.message : String(error));
}
function dataResponse(result) {
	return jsonResponse(200, {
		data: redactSensitive(result.data ?? {}),
		...typeof result.traceId === "string" ? { traceId: result.traceId } : {},
		...typeof result.trace_id === "string" ? { traceId: result.trace_id } : {}
	});
}
/**
* 处理 /api/ai-dashboard/skills 下的所有 CRUD 路由。
* 路由使用 query/body 传 id，而不使用路径参数，以便注册到 connection.fetch 的 exact route。
*/
function createSkillsApiHandler(config) {
	return async function handleSkillsApi(request) {
		try {
			if (request.method !== "GET" && !sameOrigin(request)) return fail(403, "FORBIDDEN", "拒绝跨站修改Axirow资产");
			const url = new URL(request.url);
			if (url.pathname !== SKILLS_API_PREFIX && !url.pathname.startsWith(`${SKILLS_API_PREFIX}/`)) return fail(404, "NOT_FOUND", "接口不存在");
			const route = url.pathname.slice(24).replace(/^\/+/, "");
			const method = request.method.toUpperCase();
			const query = url.searchParams;
			const token = await readToken(config);
			if (!token) return fail(401, "NO_TOKEN", "请点击下方按钮登录");
			const api = makeDomeryApi({
				apiUrl: config.apiUrl,
				token,
				timeoutMs: config.requestTimeoutMs
			}, fetch, request.signal);
			if (route === "repos") {
				if (method === "GET") {
					const repoType = cleanRepoType(query.get("repoType"));
					const pageNo = positiveInt(query.get("pageNo"), 1, 1e4);
					const pageSize = positiveInt(query.get("pageSize"), 100, 500);
					return dataResponse(await api.semanticRepoList({
						repoType,
						pageNo,
						pageSize
					}));
				}
				if (method === "POST") {
					const body = await readJsonBody(request);
					const name$1 = optionalString(body.name);
					if (!name$1) return fail(400, "INVALID_INPUT", "语义库名称 name 不能为空");
					const desc = typeof body.desc === "string" ? body.desc.trim() : void 0;
					return dataResponse(await api.semanticRepoCreate({
						name: name$1,
						...desc !== void 0 ? { desc } : {}
					}));
				}
				return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
			}
			if (route === "repo") {
				if (method === "GET") {
					const repoId = asString(query.get("repoId"));
					if (!repoId) return fail(400, "INVALID_INPUT", "repoId 不能为空");
					return dataResponse(await api.semanticRepoDetail(repoId));
				}
				if (method === "PATCH") {
					const body = await readJsonBody(request);
					const repoId = asString(body.repoId);
					if (!repoId) return fail(400, "INVALID_INPUT", "repoId 不能为空");
					if (isDataPlazaRepoId(repoId)) return fail(403, "READ_ONLY", "数据广场语义库不支持编辑");
					const patch = { repoId };
					if (body.name !== void 0) {
						const name$1 = optionalString(body.name);
						if (!name$1) return fail(400, "INVALID_INPUT", "语义库名称 name 不能为空");
						patch.name = name$1;
					}
					if (body.desc !== void 0) {
						if (typeof body.desc !== "string") return fail(400, "INVALID_INPUT", "desc 必须是字符串");
						patch.desc = body.desc.trim();
					}
					if (patch.name === void 0 && patch.desc === void 0) return fail(400, "INVALID_INPUT", "name 与 desc 至少传一个");
					return dataResponse(await api.semanticRepoUpdate(patch));
				}
				if (method === "DELETE") {
					const repoId = asString(query.get("repoId"));
					if (!repoId) return fail(400, "INVALID_INPUT", "repoId 不能为空");
					if (isDataPlazaRepoId(repoId)) return fail(403, "READ_ONLY", "数据广场语义库不支持删除");
					return dataResponse(await api.semanticRepoDelete(repoId));
				}
				return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
			}
			if (route === "recommended-queries" || route === "repo-recommend-queries") {
				if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
				const collect = (names) => {
					const values = names.flatMap((name$1) => query.getAll(name$1)).flatMap((value) => value.split(",")).map((value) => value.trim()).filter(Boolean);
					return [...new Set(values)];
				};
				const repoIds = collect(["repoId", "repoIds"]);
				if (repoIds.length === 0) return fail(400, "INVALID_INPUT", "repoId 不能为空");
				const agentIds = collect(["agentId", "agentIds"]);
				const pageNo = positiveInt(query.get("pageNo"), 1, 1e4);
				const pageSize = positiveInt(query.get("pageSize"), 20, 100);
				return dataResponse(await api.repoRecommendQueries({
					repoIds,
					agentIds,
					pageNo,
					pageSize
				}));
			}
			if (route === "connection-engines") {
				if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
				return dataResponse(await api.dataConnectionEngines());
			}
			if (route === "connections") {
				if (method === "GET") {
					const keyword = asString(query.get("keyword"));
					return dataResponse(await api.dataConnectionList(keyword));
				}
				if (method === "POST") {
					const body = await readJsonBody(request);
					const name$1 = optionalString(body.name);
					const engineCode = optionalString(body.engineCode);
					if (!name$1) return fail(400, "INVALID_INPUT", "数据连接名称 name 不能为空");
					if (!engineCode) return fail(400, "INVALID_INPUT", "引擎编码 engineCode 不能为空");
					const params = optionalParams(body.params);
					return dataResponse(await api.dataConnectionCreate({
						name: name$1,
						...body.description !== void 0 && typeof body.description === "string" ? { description: body.description.trim() } : {},
						engineCode,
						...body.authType !== void 0 && typeof body.authType === "string" && body.authType.trim() ? { authType: body.authType.trim() } : {},
						...params !== void 0 ? { params } : {},
						requestId: optionalString(body.requestId) ?? requestId()
					}));
				}
				return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
			}
			if (route === "connection") {
				if (method === "GET") {
					const connectionId = asString(query.get("connectionId"));
					if (!connectionId) return fail(400, "INVALID_INPUT", "connectionId 不能为空");
					return dataResponse(await api.dataConnectionDetail(connectionIdParam(connectionId)));
				}
				if (method === "PATCH") {
					const body = await readJsonBody(request);
					const connectionId = asString(body.connectionId);
					if (!connectionId) return fail(400, "INVALID_INPUT", "connectionId 不能为空");
					const patch = { connectionId: connectionIdParam(connectionId) };
					if (body.name !== void 0) {
						const name$1 = optionalString(body.name);
						if (!name$1) return fail(400, "INVALID_INPUT", "数据连接名称 name 不能为空");
						patch.name = name$1;
					}
					if (body.description !== void 0) {
						if (typeof body.description !== "string") return fail(400, "INVALID_INPUT", "description 必须是字符串");
						patch.description = body.description.trim();
					}
					for (const key of ["engineCode", "authType"]) if (body[key] !== void 0) {
						const value = optionalString(body[key]);
						if (!value) return fail(400, "INVALID_INPUT", `${key} 不能为空`);
						patch[key] = value;
					}
					const params = optionalParams(body.params);
					if (params !== void 0) patch.params = params;
					if (typeof body.confirm === "boolean") patch.confirm = body.confirm;
					if (Object.keys(patch).length === 1) return fail(400, "INVALID_INPUT", "至少提供一个要修改的字段");
					return dataResponse(await api.dataConnectionUpdate(patch));
				}
				if (method === "DELETE") {
					const connectionId = asString(query.get("connectionId"));
					if (!connectionId) return fail(400, "INVALID_INPUT", "connectionId 不能为空");
					return dataResponse(await api.dataConnectionDelete(connectionIdParam(connectionId)));
				}
				return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
			}
			if (route === "connection-verify") {
				if (method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
				const body = await readJsonBody(request);
				const connectionId = asString(body.connectionId);
				if (connectionId) return dataResponse(await api.dataConnectionVerify({ connectionId: connectionIdParam(connectionId) }));
				const name$1 = optionalString(body.name);
				const engineCode = optionalString(body.engineCode);
				if (!name$1 || !engineCode) return fail(400, "INVALID_INPUT", "测试未保存连接需要 name 与 engineCode");
				const params = optionalParams(body.params);
				return dataResponse(await api.dataConnectionVerify({
					name: name$1,
					engineCode,
					...body.authType !== void 0 && typeof body.authType === "string" && body.authType.trim() ? { authType: body.authType.trim() } : {},
					...params !== void 0 ? { params } : {}
				}));
			}
			if (route === "databases") {
				if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
				const connectionId = asString(query.get("connectionId"));
				if (!connectionId) return fail(400, "INVALID_INPUT", "connectionId 不能为空");
				return dataResponse(await api.dataDatabaseList({
					connectionId: connectionIdParam(connectionId),
					...query.get("keyword") ? { keyword: query.get("keyword")?.trim() } : {},
					pageNo: positiveInt(query.get("pageNo"), 1, 1e4),
					pageSize: positiveInt(query.get("pageSize"), 100, 500)
				}));
			}
			if (route === "tables") {
				if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
				const connectionId = asString(query.get("connectionId"));
				if (!connectionId) return fail(400, "INVALID_INPUT", "connectionId 不能为空");
				const parentPath = parseParentPath(query);
				return dataResponse(await api.dataTableList({
					connectionId: connectionIdParam(connectionId),
					...parentPath && parentPath.length > 0 ? { parentPath } : {},
					...query.get("keyword") ? { keyword: query.get("keyword")?.trim() } : {},
					pageNo: positiveInt(query.get("pageNo"), 1, 1e4),
					pageSize: positiveInt(query.get("pageSize"), 100, 500)
				}));
			}
			if (route === "knowledge-items") {
				if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
				return dataResponse(await api.knowledgeRepoList());
			}
			if (route === "knowledge-item-register") {
				if (method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
				const body = await readJsonBody(request);
				const repoId = asString(body.repoId);
				const connectionId = asString(body.connectionId);
				if (!repoId) return fail(400, "INVALID_INPUT", "repoId 不能为空");
				if (isDataPlazaRepoId(repoId)) return fail(403, "READ_ONLY", "数据广场语义库不支持添加知识项");
				if (!connectionId) return fail(400, "INVALID_INPUT", "connectionId 不能为空");
				const rawTables = Array.isArray(body.tables) ? body.tables : [];
				const tables = [];
				for (const entry of rawTables) {
					const node = typeof entry === "string" ? { tableId: entry } : asRecord(entry);
					const tableId = asString(node.tableId ?? node.table_id);
					if (!tableId) continue;
					const table = { tableId };
					for (const [fromKey, toKey] of [
						["name", "name"],
						["description", "description"],
						["tableStorageType", "tableStorageType"],
						["tableStorageGranularity", "tableStorageGranularity"]
					]) {
						const value = asString(node[fromKey]);
						if (value) table[toKey] = value;
					}
					tables.push(table);
				}
				if (tables.length === 0) return fail(400, "INVALID_INPUT", "至少选择一张表（tables 不能为空）");
				return dataResponse(await api.datasourceRegister({
					repoId,
					datasourceConnectionId: connectionIdParam(connectionId),
					tables
				}));
			}
			if (route === "knowledge-item-upload") {
				if (method !== "POST") return fail(405, "METHOD_NOT_ALLOWED", "不支持的请求方法");
				if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("multipart/form-data")) return fail(415, "UNSUPPORTED_MEDIA_TYPE", "上传文件必须使用 multipart/form-data");
				let form;
				try {
					form = await request.formData();
				} catch {
					return fail(400, "INVALID_FORM", "无法解析上传表单");
				}
				const fileEntry = form.get("file");
				if (!fileEntry || typeof fileEntry === "string") return fail(400, "INVALID_INPUT", "file 不能为空");
				const file = fileEntry;
				const fileName = typeof file.name === "string" && file.name.trim() ? file.name.trim() : "upload.bin";
				const extension = fileName.toLowerCase().slice(fileName.lastIndexOf("."));
				if (!UPLOAD_EXTENSIONS.has(extension)) return fail(400, "UNSUPPORTED_FILE_TYPE", `不支持的文件类型：${extension || "未知"}`);
				const bytes = new Uint8Array(await file.arrayBuffer());
				if (bytes.byteLength === 0) return fail(400, "INVALID_INPUT", "文件内容不能为空");
				if (bytes.byteLength > MAX_UPLOAD_BYTES) return fail(413, "PAYLOAD_TOO_LARGE", "文件过大，单次上传不能超过 25MB");
				const repoId = asString(form.get("repoId"));
				if (!repoId) return fail(400, "INVALID_INPUT", "repoId 不能为空");
				if (isDataPlazaRepoId(repoId)) return fail(403, "READ_ONLY", "数据广场语义库不支持添加知识项");
				const name$1 = asString(form.get("name"));
				const description = asString(form.get("description"));
				return dataResponse(await api.uploadFile({
					fileName,
					bytes,
					contentType: file.type || void 0
				}, {
					repoId,
					...name$1 ? { name: name$1 } : {},
					...description ? { description } : {}
				}));
			}
			return fail(404, "NOT_FOUND", "接口不存在");
		} catch (error) {
			return errorResponse(error);
		}
	};
}

//#endregion
//#region src/index.ts
const name = "ai-dashboard";
const inject = [
	"tools",
	"skills",
	"systemPrompt"
];
const PROMPT = `## AI 数据看板
本插件提供两部分能力：Axirow语义库 / 知识项 / 数据连接管理，以及基于所选知识库或分析结论生成动态 HTML 看板（问题分析由Axirow完成）。不负责本地查数、生成 PPT、插画报告或提供会话文件下载。

### 语义库、知识项与数据连接
用户要查看、创建、修改或删除语义库时，使用 semantic_repo_list / semantic_repo_detail / semantic_repo_create / semantic_repo_update / semantic_repo_delete。列表可用 repoType 与分页；更新至少传 name 或 desc 之一；删除前先确认 repoId 并向用户确认，删除是软删且可能因已发布/已分享被拒绝。
数据广场语义库（repoType=install / repoId 以 market- 开头）只支持查看详情与知识项，不支持编辑、删除和添加知识项；不要对其调用 semantic_repo_update、semantic_repo_delete 或 knowledge_item_create。
用户要管理数据连接时，先用 data_connection_engines 查看引擎与参数字段，再用 data_connection_list / data_connection_detail / data_connection_create / data_connection_update / data_connection_delete / data_connection_verify。connectionId 必填；params 的字段结构按引擎描述准备，密码等敏感信息只提交给Axirow，绝不在回复中复述；引擎变更等高风险操作可传 confirm=true；删除前先确认连接未被语义库引用。
用户要看语义库下的知识项时，使用 knowledge_item_list（repoId 必填，可按 keyword 过滤）。知识项以语义库为维度管理，不要按数据连接维度管理；开放文档没有通用的知识项 CRUD action，更新/删除不要编造，创建走下面的数据连接导入或文件上传。如果要查看数据连接下的数据库/表元数据，可使用 data_database_list / data_table_list（只读，parentPath 用数据库节点的 path）；Axirow开放接口不支持建库、删库、改表等 DDL。
用户要创建知识项时：可从已有数据连接把表导入语义库，调用 knowledge_item_create（repoId、connectionId、tableIds，内部 action=datasource_register）；页面也支持上传文件到指定语义库创建知识项（multipart file_upload）。两者都是非幂等写操作，失败后不要直接原样重试；上传文件前先确认语义库 ID。
执行写操作前确认目标 ID，完成后返回关键结果与 ID；鉴权失败按下方登录流程处理。

### 动态 HTML 看板
当用户要求把数据报告 / 分析结论生成动态 HTML 看板、HTML 页面或网页时：
- 如果用户提供了结论正文：调用 html_dashboard_generate，传入 conclusion（保留原意、关键数字与口径，不要自行改写或编造结论中的数据；如有原分析会话可同时传入 conversation_id）。
- 如果用户只给了问题或分析需求、没有结论文本：不要要求用户先提供结论，也不要在本地编造数据结论。如果用户消息带有「请直接使用当前已选知识库…不要再推荐知识库或让用户确认」的提示（来自推荐问题），说明知识库已经在会话中选中，直接调用 html_dashboard_generate 传入 question（不要先调用 semantic_repo_list，也不要再让用户确认）。否则先看聊天框下方是否已选知识库；未选时调用 semantic_repo_list 获取语义库列表（repoType=all，覆盖我的与数据广场），结合用户问题推荐 1 到 N 个相关语义库并说明选择理由，等待用户确认或按用户指定后，调用 html_dashboard_generate 传入 question 和 repo_ids，由Axirow基于所选知识库分析并生成动态 HTML 看板。按 ai-data-dashboard 技能执行。
发起后调用 html_dashboard_poll（传入返回的 conversation_id 和 message_id）等待完成，返回 pending 或 timeout 时继续调用；完成后调用 html_dashboard_fetch_artifact，传入 conversation_id、artifact_type="html" 和 html_dashboard_poll 返回的结论，定位看板产物并取得去Axirow查看/编辑链接；最后把用户引导去Axirow查看/编辑产物（产物卡片上的「预览」也可以在 DSH 侧边栏打开）。若工具结果返回Axirow会话链接（https://axirow.ai/ai-chat?conversation=...），也在回复中把它作为可点击的 Markdown 链接提供；在 DSH 窗口内点击会直接打开「看板」里的对应产物（外部点击则进入Axirow会话页）。不要在插件里下载文件，不要调用 present，也不要提供 fileUrl 或下载链接。动态 HTML 看板生成可能需要几分钟。
聊天框下方的「数据语义库」选择器支持多选并按当前会话保存；html_dashboard_generate 在未显式传 repo_ids / repo_id 时，会自动把选中的全部语义库作为 repo_info 传给Axirow，并把 tool_info 固定为 html-dashboard 看板，无需在 conclusion 里重复知识库。
聊天输入框里的「报告样式」选择器由插件自动把选中的样式（如 学术报告风、黑金商务风 等）拼进 html_dashboard_generate 的请求，无需在 conclusion 里重复样式，也不要改写用户选定的样式。
没有登录或鉴权失败时，调用 html_dashboard_oauth_login 发起 OAuth2 授权，授权按钮由卡片展示，不要向用户展开回调地址或链接参数，并在本轮结束；用户完成授权后调用 html_dashboard_oauth_login_wait 检查结果。用户直接给出 token 时调用 html_dashboard_set_token 保存。`;
function sessionIdFromExec(exec) {
	if (!exec || typeof exec !== "object") return "";
	const record = exec;
	const candidates = [
		record.agent?.session?.id,
		record.agent?.sessionId,
		record.session?.id,
		record.sessionId
	];
	for (const candidate of candidates) if (typeof candidate === "string" && candidate.trim()) return candidate.trim();
	return "";
}
function apply(ctx, config) {
	const jobs = reportActivity(config.maxWaitMs);
	const updates = maintenance("dsh-ai-data-dashboard");
	ctx.effect(() => guardUpdates(jobs.busy), name + ".updates");
	const getService = typeof ctx.get === "function" ? ctx.get.bind(ctx) : () => void 0;
	const getOrigin = () => {
		try {
			const advertised = getService("webApp")?.getAdvertisedUrl?.();
			if (advertised) return advertised;
			return getService("webServer")?.getOrigin?.();
		} catch {
			return;
		}
	};
	const oauth = createDomeryOAuth(config, {
		getOrigin,
		verifyToken: createDomeryTokenVerifier(config)
	});
	oauth.status().catch(() => void 0);
	let activeLocale = "zh";
	let activeStyle = "";
	const knowledgeRepoBindings = /* @__PURE__ */ new Map();
	let defaultKnowledgeRepoIds = [];
	const repoIdsForExec = (exec) => {
		const sessionId = sessionIdFromExec(exec);
		if (sessionId && knowledgeRepoBindings.has(sessionId)) return knowledgeRepoBindings.get(sessionId) ?? [];
		return defaultKnowledgeRepoIds;
	};
	let toolDisposers = [];
	const registerTools = () => {
		for (const dispose of toolDisposers) dispose();
		toolDisposers = domeryTools(config, oauth, {
			jobs,
			getLocale: () => activeLocale,
			getStyle: () => activeStyle,
			getRepoIds: repoIdsForExec,
			getRepoId: (exec) => repoIdsForExec(exec)[0] ?? ""
		}).concat(dashboardSkillsTools(config, { getLocale: () => activeLocale }).map((tool) => ({
			...tool,
			execute: (...args) => jobs.during(async () => tool.execute(...args))
		}))).map((tool) => ctx.tools.register(tool));
	};
	const setLocale = (value) => {
		const next = normalizeToolLocale(value);
		if (next !== activeLocale) {
			activeLocale = next;
			registerTools();
		}
		return activeLocale;
	};
	const handleSkillsApi = createSkillsApiHandler(config);
	ctx.effect(() => () => oauth.dispose(), "ai-dashboard.oauth");
	ctx.effect(() => {
		registerTools();
		return () => {
			for (const dispose of toolDisposers) dispose();
			toolDisposers = [];
		};
	}, "ai-dashboard.tools");
	ctx.effect(() => ctx.skills.registerProvider(() => domerySkillProvider), "ai-dashboard.skill");
	ctx.effect(() => ctx.systemPrompt.section({
		name: "tool:ai-dashboard",
		order: 117,
		text: PROMPT
	}), "ai-dashboard.prompt");
	const inject$1 = ctx.inject;
	if (typeof inject$1 === "function") {
		inject$1.call(ctx, ["webServer"], (webCtx) => {
			const scoped = webCtx;
			scoped.effect(() => scoped.on("webserver/request", async (request, response, next) => {
				const host = request.headers.host?.toLowerCase();
				const base = config.oauthRedirectUri.trim() || getOrigin();
				let expectedHost;
				try {
					expectedHost = base ? new URL(base).host.toLowerCase() : void 0;
				} catch {
					expectedHost = void 0;
				}
				if (!host || !expectedHost || host !== expectedHost || request.url?.split("?", 1)[0] !== oauth.callbackPath) {
					await next();
					return;
				}
				await oauth.handleCallback(request, response);
			}), "ai-dashboard.oauth-callback-request");
			scoped.effect(() => scoped.webServer.register({
				kind: "exact",
				path: oauth.callbackPath,
				auth: "anonymous",
				handler: (request, response) => oauth.handleCallback(request, response)
			}), "ai-dashboard.oauth-callback");
		});
		inject$1.call(ctx, ["connection"], (connectionCtx) => {
			const scoped = connectionCtx;
			scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: "/api/dsh-ai-data-dashboard/cloud",
					methods: ["POST"],
					requestBody: "buffered",
					fetch: async (request) => {
						const input = await request.json().catch(() => null);
						if (input?.action !== "maintenance") return new Response(null, { status: 400 });
						return Response.json(await updates(input), { headers: { "cache-control": "no-store" } });
					}
				});
				return () => {
					dispose();
				};
			}, name + ".update-api");
			scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: "/api/ai-dashboard/locale",
					methods: ["POST"],
					requestBody: "buffered",
					fetch: async (request) => {
						const locale = setLocale((await request.json().catch(() => null))?.locale);
						return new Response(JSON.stringify({ locale }), {
							status: 200,
							headers: {
								"content-type": "application/json; charset=utf-8",
								"cache-control": "no-store"
							}
						});
					}
				});
				return () => {
					dispose();
				};
			}, "ai-dashboard.locale-api");
			scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: "/api/ai-dashboard/oauth/login",
					methods: ["POST"],
					requestBody: "buffered",
					fetch: (request) => handleDomeryOAuthApi(oauth, request)
				});
				return () => {
					dispose();
				};
			}, "ai-dashboard.oauth-api");
			scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: "/api/ai-dashboard/style",
					methods: ["POST"],
					requestBody: "buffered",
					fetch: async (request) => {
						activeStyle = normalizeReportStyle((await request.json().catch(() => null))?.style);
						return new Response(JSON.stringify({ style: activeStyle }), {
							status: 200,
							headers: {
								"content-type": "application/json; charset=utf-8",
								"cache-control": "no-store"
							}
						});
					}
				});
				return () => {
					dispose();
				};
			}, "ai-dashboard.style-api");
			scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: "/api/ai-dashboard/knowledge-base",
					methods: ["GET", "POST"],
					requestBody: "buffered",
					fetch: async (request) => {
						const jsonHeaders = {
							"content-type": "application/json; charset=utf-8",
							"cache-control": "no-store"
						};
						const url = new URL(request.url);
						if (request.method === "GET") {
							const sessionId$1 = (url.searchParams.get("sessionId") ?? "").trim();
							const repoIds$1 = sessionId$1 ? knowledgeRepoBindings.get(sessionId$1) ?? [] : defaultKnowledgeRepoIds;
							return new Response(JSON.stringify({
								repoIds: repoIds$1,
								repoId: repoIds$1[0] ?? ""
							}), {
								status: 200,
								headers: jsonHeaders
							});
						}
						const body = await request.json().catch(() => null);
						const sessionId = typeof body?.sessionId === "string" ? body.sessionId.trim() : "";
						const rawRepoIds = Array.isArray(body?.repoIds) ? body.repoIds : typeof body?.repoId === "string" && body.repoId.trim() ? [body.repoId] : [];
						const repoIds = [...new Set(rawRepoIds.filter((id) => typeof id === "string").map((id) => id.trim()).filter(Boolean))];
						if (!sessionId) return new Response(JSON.stringify({
							error: "invalid_request",
							message: "缺少 sessionId"
						}), {
							status: 400,
							headers: jsonHeaders
						});
						if (repoIds.length > 0) {
							knowledgeRepoBindings.set(sessionId, repoIds);
							defaultKnowledgeRepoIds = repoIds;
						} else {
							const previous = knowledgeRepoBindings.get(sessionId) ?? [];
							knowledgeRepoBindings.delete(sessionId);
							if (previous.join("\0") === defaultKnowledgeRepoIds.join("\0")) defaultKnowledgeRepoIds = [];
						}
						return new Response(JSON.stringify({
							repoIds,
							repoId: repoIds[0] ?? ""
						}), {
							status: 200,
							headers: jsonHeaders
						});
					}
				});
				return () => {
					dispose();
				};
			}, "ai-dashboard.knowledge-base-api");
			scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: "/api/ai-dashboard/artifact/html",
					methods: ["GET"],
					requestBody: "buffered",
					fetch: (request) => jobs.during(() => handleDomeryArtifactHtml(config, request))
				});
				return () => {
					dispose();
				};
			}, "ai-dashboard.artifact-html");
			scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: DASHBOARD_SQL_ROUTE,
					methods: ["POST"],
					requestBody: "buffered",
					fetch: (request) => jobs.during(() => handleDashboardSql(config, request))
				});
				return () => {
					dispose();
				};
			}, "ai-dashboard.dashboard-sql-api");
			scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: "/api/ai-dashboard/artifacts",
					methods: ["GET", "DELETE"],
					requestBody: "buffered",
					fetch: (request) => handleDomeryArtifactsApi(config.tokenFile, request, config.platformUrlPrefix)
				});
				return () => {
					dispose();
				};
			}, "ai-dashboard.artifacts-api");
			const skillsRoutes = [
				{
					path: `${SKILLS_API_PREFIX}/repos`,
					methods: ["GET", "POST"],
					name: "repos"
				},
				{
					path: `${SKILLS_API_PREFIX}/repo`,
					methods: [
						"GET",
						"PATCH",
						"DELETE"
					],
					name: "repo"
				},
				{
					path: `${SKILLS_API_PREFIX}/recommended-queries`,
					methods: ["GET"],
					name: "recommended-queries"
				},
				{
					path: `${SKILLS_API_PREFIX}/repo-recommend-queries`,
					methods: ["GET"],
					name: "repo-recommend-queries"
				},
				{
					path: `${SKILLS_API_PREFIX}/connection-engines`,
					methods: ["GET"],
					name: "engines"
				},
				{
					path: `${SKILLS_API_PREFIX}/connections`,
					methods: ["GET", "POST"],
					name: "connections"
				},
				{
					path: `${SKILLS_API_PREFIX}/connection`,
					methods: [
						"GET",
						"PATCH",
						"DELETE"
					],
					name: "connection"
				},
				{
					path: `${SKILLS_API_PREFIX}/connection-verify`,
					methods: ["POST"],
					name: "verify"
				},
				{
					path: `${SKILLS_API_PREFIX}/databases`,
					methods: ["GET"],
					name: "databases"
				},
				{
					path: `${SKILLS_API_PREFIX}/tables`,
					methods: ["GET"],
					name: "tables"
				},
				{
					path: `${SKILLS_API_PREFIX}/knowledge-items`,
					methods: ["GET"],
					name: "knowledge-items"
				},
				{
					path: `${SKILLS_API_PREFIX}/knowledge-item-register`,
					methods: ["POST"],
					name: "knowledge-item-register"
				},
				{
					path: `${SKILLS_API_PREFIX}/knowledge-item-upload`,
					methods: ["POST"],
					name: "knowledge-item-upload"
				}
			];
			for (const route of skillsRoutes) scoped.effect(() => {
				const dispose = scoped.connection.fetch.register({
					path: route.path,
					methods: route.methods,
					requestBody: "buffered",
					fetch: (request) => jobs.during(() => handleSkillsApi(request))
				});
				return () => {
					dispose();
				};
			}, `ai-dashboard.skills-${route.name}-api`);
		});
	}
}

//#endregion
export { Config, apply, inject, name };