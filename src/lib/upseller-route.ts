/** Erros do site da UpSeller convertidos em respostas de API. */
import { ApiError } from "./api";
import { UpsellerAuthError, UpsellerWebError } from "./upseller-web";

export async function upsellerCall<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof UpsellerAuthError) throw new ApiError(409, err.message, "UPSELLER_AUTH");
    if (err instanceof UpsellerWebError) throw new ApiError(502, err.message, "UPSELLER");
    if (err instanceof ApiError) throw err;
    console.error("[upseller]", err);
    throw new ApiError(502, "Não consegui falar com a UpSeller agora. Tente em instantes.", "UPSELLER");
  }
}
