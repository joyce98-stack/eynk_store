/** Runs once when the server starts. Checks waiting M-Pesa prompts every minute. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NEXT_PHASE !== "phase-production-build") {
    const { checkWaitingPrompts } = await import("@/lib/payments");
    let busy = false;
    const timer = setInterval(async () => {
      if (busy) return;
      busy = true;
      try {
        await checkWaitingPrompts();
      } catch (err) {
        console.error("[EYNK] Could not check waiting M-Pesa prompts:", err instanceof Error ? err.message : err);
      } finally {
        busy = false;
      }
    }, 60_000);
    timer.unref?.();
  }
}
