import { streamText, NoOutputGeneratedError, type ModelMessage } from 'ai';
import {
  detect,
  recordCall,
  recordResult,
  resetHistory,
} from './loop-detection.js';
import {
  isRetryable,
  calculateDelay,
  sleep,
  looksLikeNetworkOrTlsFailure,
} from './retry.js';
import { ToolRegistry } from './tools/tool-registry.js';
import { UsageTracker, normalizeUsage } from './usage/tracker.js';
const MAX_STEPS = 15;
const MAX_RETRIES = 3;
const TOKEN_BUDGET = 15000;

function tokenTotal(v: unknown): number {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object' && 'total' in v) {
    const t = (v as { total?: unknown }).total;
    return typeof t === 'number' ? t : 0;
  }
  return 0;
}

export async function agentLoop(
  model: any,
  registry: ToolRegistry,
  skillTool: any,
  messages: ModelMessage[],
  system: string,
  tracker?: UsageTracker,
) {
  let step = 0;
  let totalTokens = 0;
  resetHistory();
  while (step < MAX_STEPS) {
    step++;
    console.log(`\n--- Step ${step} ---`);

    let hasToolCall = false;
    let fullText = '';
    let shouldBreak = false;
    let lastToolCall: { name: string; input: unknown } | null = null;
    let stepResponse: Awaited<ReturnType<typeof streamText>['response']>;
    let stepUsage: Awaited<ReturnType<typeof streamText>['usage']>;

    // 步骤级重试：包裹整个 stream 消费过程
    for (let attempt = 1; ; attempt++) {
      let transportFailure = false;
      try {
        const result = streamText({
          model,
          system,
          tools: { ...registry.toAISDKFormat() },
          messages,
          maxRetries: 0,
          onError: ({ error }) => {
            if (looksLikeNetworkOrTlsFailure(error)) transportFailure = true;
            console.error('  [streamText onError]', error);
          },
        });

        for await (const part of result.fullStream) {
          switch (part.type) {
            case 'text-delta':
              process.stdout.write(part.text);
              fullText += part.text;
              break;

            case 'error':
              if (looksLikeNetworkOrTlsFailure(part.error)) {
                transportFailure = true;
              }
              console.error('  [流错误分片]', part.error);
              break;

            case 'tool-error':
              console.error('  [工具错误]', part.toolName, part.error);
              break;

            case 'abort':
              console.error('  [流中止]', part.reason ?? '(无原因)');
              break;

            case 'tool-call': {
              hasToolCall = true;
              lastToolCall = { name: part.toolName, input: part.input };
              console.log(
                `  [调用: ${part.toolName}(${JSON.stringify(part.input)})]`,
              );

              const detection = detect(part.toolName, part.input);
              if (detection.stuck) {
                console.log(`  ${detection.message}`);
                if (detection.level === 'critical') {
                  shouldBreak = true;
                } else {
                  messages.push({
                    role: 'user' as const,
                    content: `[系统提醒] ${detection.message}。请换一个思路解决问题，不要重复同样的操作。`,
                  });
                }
              }
              recordCall(part.toolName, part.input);
              break;
            }

            case 'tool-result':
              console.log(`  [结果: ${JSON.stringify(part.output)}]`);
              if (lastToolCall) {
                recordResult(
                  lastToolCall.name,
                  lastToolCall.input,
                  part.output,
                );
              }
              break;
          }
        }

        stepResponse = await result.response;
        stepUsage = await result.usage;
        break;
      } catch (error) {
        if (NoOutputGeneratedError.isInstance(error)) {
          if (transportFailure && attempt < MAX_RETRIES) {
            const delay = calculateDelay(attempt);
            console.error(
              `  [重试] 检测到网络/TLS 类失败，${delay}ms 后重试（${attempt}/${MAX_RETRIES}）…`,
            );
            await sleep(delay);
            hasToolCall = false;
            fullText = '';
            shouldBreak = false;
            lastToolCall = null;
            continue;
          }
          console.error(
            '\n[本轮已跳过] 模型无有效输出。常见原因：① 本机或代理到 https://dashscope.aliyuncs.com 不通（TLS 断开、超时、other side closed）；若日志里出现 localAddress 为 198.18.x.x，多为 Clash/Sing-box TUN，请把 dashscope.aliyuncs.com 设为直连或暂时关闭 TUN。② 会话 JSONL 格式错误导致 InvalidPrompt。',
          );
          return;
        }
        if (attempt > MAX_RETRIES || !isRetryable(error as Error)) throw error;
        const delay = calculateDelay(attempt);
        console.log(error, 'error');
        console.log(
          `  [重试] 第 ${attempt}/${MAX_RETRIES} 次失败，${delay}ms 后重试...`,
        );
        await sleep(delay);
        hasToolCall = false;
        fullText = '';
        shouldBreak = false;
        lastToolCall = null;
      }
    }

    if (shouldBreak) {
      console.log('\n[循环检测触发，Agent 已停止]');
      break;
    }

    messages.push(...stepResponse!.messages);

    // 把 usage 喂给 tracker；tracker 内部按四类 token 分别累加并算 cost
    const norm = normalizeUsage(stepUsage);
    const stepRecord = tracker?.record(model?.modelId || 'mock-model', norm);
    totalTokens +=
      norm.inputTokens +
      norm.outputTokens +
      norm.cacheReadTokens +
      norm.cacheWriteTokens;

    // Token 预算追踪
    // const inp = tokenTotal(
    //   (stepUsage as { inputTokens?: unknown })?.inputTokens,
    // );
    // const out = tokenTotal(
    //   (stepUsage as { outputTokens?: unknown })?.outputTokens,
    // );
    // totalTokens += inp + out;
    const pct = Math.round((totalTokens / TOKEN_BUDGET) * 100);
    console.log(`  [Token] ${totalTokens}/${TOKEN_BUDGET} (${pct}%)`);
    if (totalTokens > TOKEN_BUDGET) {
      console.log('\n[Token 预算耗尽，强制停止]');
      break;
    }

    if (!hasToolCall) {
      if (fullText) console.log();
      break;
    }

    console.log('  → 继续下一步...');
  }

  if (step >= MAX_STEPS) {
    console.log('\n[达到最大步数限制，强制停止]');
  }
}
