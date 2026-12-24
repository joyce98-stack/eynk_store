import http from "node:http";
import type { AddressInfo } from "node:net";

/** A pretend Safaricom, so payments can be tested without real keys or money. */
export async function startFakeDaraja(port = 0) {
  const pushes: (Record<string, string | number> & { CheckoutRequestID: string })[] = [];
  const results = new Map<string, { ResultCode: string; ResultDesc: string }>();
  let rejectNext = "";
  let queries = 0;
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.url?.startsWith("/oauth")) return send(200, { access_token: "fake", expires_in: "3599" });
    if (req.url === "/mpesa/stkpush/v1/processrequest") {
      if (rejectNext) {
        const errorMessage = rejectNext;
        rejectNext = "";
        return send(400, { errorCode: "400.002.02", errorMessage });
      }
      const CheckoutRequestID = `ws_CO_${Date.now()}_${pushes.length}`;
      pushes.push({ ...body, CheckoutRequestID });
      return send(200, { ResponseCode: "0", CheckoutRequestID, MerchantRequestID: `m-${pushes.length}` });
    }
    if (req.url === "/mpesa/stkpushquery/v1/query") {
      queries++;
      return send(200, results.get(body.CheckoutRequestID) || { ResultCode: "4999", ResultDesc: "The transaction is still under processing" });
    }
    send(404, {});
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    pushes,
    queryCount: () => queries,
    setResult: (id: string, code: number) => results.set(id, { ResultCode: String(code), ResultDesc: `code ${code}` }),
    rejectNext: (message: string) => {
      rejectNext = message;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** The message Safaricom posts back after a prompt. */
export function callbackBody(push: { CheckoutRequestID: string; Amount?: string | number }, code: number, receipt = "", amount = push.Amount) {
  return {
    Body: {
      stkCallback: {
        MerchantRequestID: "m",
        CheckoutRequestID: push.CheckoutRequestID,
        ResultCode: code,
        ResultDesc: `code ${code}`,
        ...(code === 0
          ? { CallbackMetadata: { Item: [{ Name: "Amount", Value: amount }, { Name: "MpesaReceiptNumber", Value: receipt }] } }
          : {}),
      },
    },
  };
}
