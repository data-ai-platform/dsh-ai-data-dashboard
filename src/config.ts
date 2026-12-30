import z from '@deepseek-ai/schemastery';
import {
  DOMERY_BASE_URL,
  PLATFORM_URL_PREFIX,
  TOKEN_PAGE_URL,
} from './fragment.ts';

export const API_URL = `${DOMERY_BASE_URL}/external/abi_shakespeare/openapi/open/skills`;
export const FILE_UPLOAD_URL = `${DOMERY_BASE_URL}/external/abi_shakespeare/openapi/open/file_upload`;
export const OAUTH_AUTHORIZE_URL = `${DOMERY_BASE_URL}/connect/authorize`;
export const OAUTH_TOKEN_URL = `${DOMERY_BASE_URL}/external/abi_shakespeare/oauth/token`;

/** 插件配置：profile / 补丁层可覆盖，凭据本身只落在 tokenFile。 */
export const Config = z.object({
  apiUrl: z.string().default(API_URL),
  fileUploadUrl: z.string().default(FILE_UPLOAD_URL),
  oauthAuthorizeUrl: z.string().default(OAUTH_AUTHORIZE_URL),
  oauthTokenUrl: z.string().default(OAUTH_TOKEN_URL),
  oauthClientId: z.string().default('deepseek-harness'),
  oauthScope: z.string().default('skills'),
  oauthRedirectUri: z.string().default(''),
  tokenPageUrl: z.string().default(TOKEN_PAGE_URL),
  platformUrlPrefix: z.string().default(PLATFORM_URL_PREFIX),
  tokenFile: z.string().default('~/.dsh/ai-dashboard/token'),
  // 所有 AI 报告类插件共用的 Axirow token；登录任意一个就会同步给其它插件。
  sharedTokenFile: z.string().default('~/.dsh/ai-shared/token'),
  tokenFallbackFiles: z.array(z.string()).default([
    '~/.dsh/ai-html-dashboard/token',
    '~/.dsh/ai-visual-data-report/token',
  ]),
  pollIntervalMs: z.number().default(5000),
  // 一次 html_dashboard_poll 最长等待 30 分钟；HTML 生成在高峰期可能超过 10 分钟。
  maxWaitMs: z.number().default(1800000),
  requestTimeoutMs: z.number().default(30000),
  // datasource_register 全链路（建连接 + 拉元数据 + 建知识项）可能到分钟级。
  datasourceRegisterTimeoutMs: z.number().default(180000),
  uploadTimeoutMs: z.number().default(120000),
});

export interface DomeryConfig {
  apiUrl: string;
  fileUploadUrl?: string;
  oauthAuthorizeUrl: string;
  oauthTokenUrl: string;
  oauthClientId: string;
  oauthScope: string;
  oauthRedirectUri: string;
  tokenPageUrl: string;
  platformUrlPrefix: string;
  tokenFile: string;
  sharedTokenFile?: string;
  tokenFallbackFiles?: string[];
  pollIntervalMs: number;
  maxWaitMs: number;
  requestTimeoutMs: number;
  datasourceRegisterTimeoutMs?: number;
  uploadTimeoutMs?: number;
}
