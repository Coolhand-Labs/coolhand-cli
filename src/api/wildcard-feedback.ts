import { FeedbackService, type FeedbackServiceConfig } from 'coolhand-node';

/**
 * `FeedbackService` that sends the collector the caller put on the feedback. The SDK's
 * `createFeedback` replaces it with `coolhand-node-<version>-manual`, and the server recognises a
 * wildcard report (and issues it a reference number) only by "wildcard" in the collector.
 */
class CallerCollectorFeedbackService extends FeedbackService {
  protected override addCollectorToData<T extends Record<string, unknown>>(data: T): T & { collector: string } {
    return data as T & { collector: string };
  }
}

export function createWildcardFeedbackService(
  config: Pick<FeedbackServiceConfig, 'apiKey' | 'baseUrl' | 'requestTimeoutMs'>
): FeedbackService {
  return new CallerCollectorFeedbackService({ ...config, silent: true });
}
