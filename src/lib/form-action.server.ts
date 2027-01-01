import "server-only";

import { unstable_rethrow } from "next/navigation";

import { errorText } from "@/lib/error-text";
import { getUnexpectedErrorMessage, isNetworkError } from "@/lib/errors";
import type { FormState } from "@/lib/form-state";

// Safety net for form Server Actions. Expected failures are returned as
// FormState by the action itself; anything that throws is logged and turned
// into a message instead of crashing the page. redirect() still works.
export function withFormErrors<State extends FormState, Input = FormData>(
  action: (state: State, input: Input) => Promise<State>,
) {
  return async (state: State, input: Input): Promise<State> => {
    try {
      return await action(state, input);
    } catch (error) {
      unstable_rethrow(error);
      // Log the message only; never the submitted form data.
      console.error("Form action failed:", errorText(error));

      return {
        ...state,
        status: "error",
        message: getUnexpectedErrorMessage(error),
        code: isNetworkError(error) ? "network_error" : "unexpected_error",
        fieldErrors: undefined,
      };
    }
  };
}
