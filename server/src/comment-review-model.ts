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

/** 读取服务端环境变量中的评论复核模型配置。 */
export function getEnvReviewModelConfig(): CommentReviewModelConfig {
  return {
    baseUrl: process.env.MINIMAX_BASE_URL,
    apiKey: process.env.MINIMAX_API_KEY,
    model: process.env.MINIMAX_MODEL,
    effort: process.env.COMMENT_REVIEW_EFFORT,
  };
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
