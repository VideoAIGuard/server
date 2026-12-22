/** 使用 MiniMax 的 Anthropic 兼容接口按分类复核评论（含正文、昵称、签名、外链、等级与粉丝数）。 */
import Anthropic from '@anthropic-ai/sdk';
import {
  SYSTEM_PROMPT,
  buildProfileReviewPayload,
  buildReviewPayload,
  buildSocialReviewPayload,
  getProfileSystemPrompt,
  getSocialSystemPrompt,
  getSystemPromptForCategory,
  isLlmReviewConfigured,
  parseReviewVerdict,
  validateModelConfig,
  type CommentBlockCategory,
  type CommentReviewModelConfig,
  type ProfileReport,
  type SocialCommentReport,
  type VerifiedComment,
} from './comment-review-core';

import { getEffectiveReviewModelConfig } from './runtime-config';

export {
  SYSTEM_PROMPT,
  buildReviewPayload,
  getSystemPromptForCategory,
  isLlmReviewConfigured,
  parseReviewVerdict,
  type CommentBlockCategory,
  type CommentReviewModelConfig,
  type VerifiedComment,
};

/** 读取当前生效的评论复核模型配置（支持 LMDB 运行时覆写 -> .env -> 默认值三层优先级）。 */
export function getEnvReviewModelConfig(): CommentReviewModelConfig {
  return getEffectiveReviewModelConfig();
}

/** 供运维面板主动探测当前生效的大模型接口连通性与响应耗时（真实请求，无模拟）。 */
export async function testReviewModelConnectivity(): Promise<{
  ok: boolean;
  model?: string;
  baseUrl?: string;
  latencyMs: number;
  error?: string;
}> {
  const startedAt = Date.now();
  try {
    const { baseUrl, apiKey, model } = validateModelConfig(getEnvReviewModelConfig());
    const client = new Anthropic({
      apiKey,
      baseURL: baseUrl,
      timeout: 15_000,
      maxRetries: 0,
    });
    const response = await client.messages.create(
      {
        model,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'Reply OK' }],
      },
      { signal: AbortSignal.timeout(15_000) },
    );
    const hasText = response.content.some((block) => block.type === 'text' && block.text.trim().length > 0);
    return {
      ok: hasText,
      model,
      baseUrl,
      latencyMs: Date.now() - startedAt,
      error: hasText ? undefined : '模型未返回文本内容',
    };
  } catch (error) {
    const message = error instanceof Anthropic.APIError
      ? `HTTP ${error.status ?? 'unknown'} (${error.name}): ${error.message}`
      : error instanceof Error
        ? error.message
        : '未知错误';
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: message.slice(0, 200),
    };
  }
}

async function invokeAnthropicReview(systemPrompt: string, userContent: string): Promise<boolean> {
  const { baseUrl, apiKey, model, effort } = validateModelConfig(getEnvReviewModelConfig());
  const client = new Anthropic({
    apiKey,
    baseURL: baseUrl,
    timeout: 20_000,
    maxRetries: 0,
  });
  const params: Record<string, unknown> = {
    model,
    max_tokens: 4096,
    system: systemPrompt,
    messages: [{ role: 'user', content: userContent }],
  };
  if (effort) {
    params.thinking = { type: 'adaptive' };
    params.output_config = { effort };
  }
  const response = await client.messages.create(
    params as unknown as Anthropic.MessageCreateParamsNonStreaming,
    { signal: AbortSignal.timeout(20_000) },
  );
  if (response.stop_reason !== 'end_turn') throw new Error('评论复核模型未完成判定');
  const content = response.content.filter(block => block.type === 'text').map(block => block.text).join('').trim();
  return parseReviewVerdict(content);
}

export async function reviewComment(
  comment: VerifiedComment,
  category: CommentBlockCategory = 'ai',
): Promise<boolean> {
  return invokeAnthropicReview(
    getSystemPromptForCategory(category),
    buildReviewPayload(comment, category),
  );
}

export async function reviewSocialComment(report: SocialCommentReport): Promise<boolean> {
  return invokeAnthropicReview(
    getSocialSystemPrompt(report.platform, report.category),
    buildSocialReviewPayload(report),
  );
}

export async function reviewProfile(report: ProfileReport): Promise<boolean> {
  return invokeAnthropicReview(
    getProfileSystemPrompt(report.platform, report.category),
    buildProfileReviewPayload(report),
  );
}
