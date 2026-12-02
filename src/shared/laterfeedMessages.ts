import * as v from 'valibot';

const AuthActionSchema = v.picklist(['LATERFEED_AUTH_STATE', 'LATERFEED_SIGN_IN', 'LATERFEED_SIGN_OUT']);
const PlusReadActionSchema = v.picklist(['LATERFEED_PLUS_REFRESH', 'LATERFEED_CHECKOUT_STATE', 'LATERFEED_ACCOUNT_UPDATE']);
const CheckoutActionSchema = v.picklist(['LATERFEED_CHECKOUT', 'LATERFEED_CHECKOUT_RESTART']);
const RetrySettingsResetSchema = v.literal('LATERFEED_RETRY_SETTINGS_RESET');

/** Account IPC is available only to the extension's options/popup surface. */
export const LaterFeedAccountMessageSchema = v.variant('type', [
  v.object({ type: AuthActionSchema }),
  v.object({ type: PlusReadActionSchema }),
  v.object({ type: CheckoutActionSchema, openFullView: v.optional(v.boolean()) }),
  v.object({ type: RetrySettingsResetSchema }),
]);

export type LaterFeedAuthAction = v.InferOutput<typeof AuthActionSchema>;
export type LaterFeedAccountMessage = v.InferOutput<typeof LaterFeedAccountMessageSchema>;
export type LaterFeedAccountAction = LaterFeedAccountMessage['type'];

const accountActions: ReadonlySet<string> = new Set([
  ...AuthActionSchema.options, ...PlusReadActionSchema.options, ...CheckoutActionSchema.options, RetrySettingsResetSchema.literal,
]);

/** Classify already validated IPC without parsing its payload again. */
export function isLaterFeedAccountMessage(message: { type: string }): message is LaterFeedAccountMessage {
  return accountActions.has(message.type);
}
