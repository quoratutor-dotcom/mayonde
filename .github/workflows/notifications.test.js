// A real local HTTP server implementing Pesapal's documented API 3.0
// contract (Auth/RequestToken, URLSetup/RegisterIPN,
// Transactions/SubmitOrderRequest, Transactions/GetTransactionStatus) —
// same request/response shapes verified against developer.pesapal.com.
//
// This exists for the same reason the SMTP tests spin up a real local
// SMTP server rather than mocking fetch(): it proves the actual client
// code (backend/payments/pesapal.js) sends genuinely well-formed HTTP
// requests and correctly parses genuinely well-formed responses,
// following the real documented protocol — not that some mocked function
// was called with some arguments. What it can't prove is that Pesapal's
// own live servers behave identically to their own docs, or that a real
// merchant account/live keys work — same category of limitation already
// called out for real SMTP delivery.
const http = require('http');
const crypto = require('crypto');

function uid() { return crypto.randomBytes(16).toString('hex'); }

function createMockPesapalServer() {
  const orders = new Map(); // orderTrackingId -> { statusCode, merchantReference, amount, currency }
  let lastAuthBody = null;
  let requestLog = [];

  function respondJson(res, statusCode, body) {
    const data = JSON.stringify(body);
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(data);
  }

  const server = http.createServer((req, res) => {
    let chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://localhost');
      let body = {};
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; } catch (_) { /* GET requests have no body */ }
      requestLog.push({ method: req.method, path: url.pathname, body, headers: req.headers });

      // ── Auth ──
      if (url.pathname === '/api/Auth/RequestToken' && req.method === 'POST') {
        lastAuthBody = body;
        if (!body.consumer_key || !body.consumer_secret) {
          return respondJson(res, 200, { token: null, error: { code: '401', message: 'Invalid consumer_key/secret' }, status: '500', message: 'Authentication failed' });
        }
        return respondJson(res, 200, {
          token: 'mock-token-' + uid(),
          expiryDate: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
          error: null, status: '200', message: 'Request processed successfully',
        });
      }

      // ── RegisterIPN ──
      if (url.pathname === '/api/URLSetup/RegisterIPN' && req.method === 'POST') {
        if (!req.headers.authorization) return respondJson(res, 401, { error: { message: 'Missing bearer token' } });
        return respondJson(res, 200, {
          url: body.url,
          created_date: new Date().toISOString(),
          ipn_id: 'mock-ipn-' + uid(),
          notification_type: body.ipn_notification_type === 'GET' ? 1 : 0,
          ipn_notification_type_description: body.ipn_notification_type,
          ipn_status: 1, ipn_status_description: 'Active',
          error: null, status: '200',
        });
      }

      // ── SubmitOrderRequest ──
      if (url.pathname === '/api/Transactions/SubmitOrderRequest' && req.method === 'POST') {
        if (!req.headers.authorization) return respondJson(res, 401, { error: { message: 'Missing bearer token' } });
        if (!body.id || !body.currency || !body.amount || !body.notification_id) {
          return respondJson(res, 200, { order_tracking_id: null, error: { message: 'Missing required field' }, status: '500' });
        }
        const orderTrackingId = uid();
        orders.set(orderTrackingId, {
          statusCode: 0, // INVALID/pending until the test marks it completed
          merchantReference: body.id,
          amount: body.amount,
          currency: body.currency,
        });
        return respondJson(res, 200, {
          order_tracking_id: orderTrackingId,
          merchant_reference: body.id,
          redirect_url: `http://mock-pesapal-checkout.test/pay/${orderTrackingId}`,
          error: null, status: '200',
        });
      }

      // ── GetTransactionStatus ──
      if (url.pathname === '/api/Transactions/GetTransactionStatus' && req.method === 'GET') {
        if (!req.headers.authorization) return respondJson(res, 401, { error: { message: 'Missing bearer token' } });
        const orderTrackingId = url.searchParams.get('orderTrackingId');
        const order = orders.get(orderTrackingId);
        if (!order) return respondJson(res, 200, { status_code: 0, payment_status_description: 'INVALID', error: { message: 'Order not found' }, status: '200' });
        const descByCode = { 0: 'INVALID', 1: 'COMPLETED', 2: 'FAILED', 3: 'REVERSED' };
        return respondJson(res, 200, {
          payment_method: 'MPESA',
          amount: order.amount,
          created_date: new Date().toISOString(),
          confirmation_code: 'MOCK-CONF-' + uid().slice(0, 8),
          payment_status_description: descByCode[order.statusCode],
          description: 'Mock transaction status',
          message: 'Request processed successfully',
          payment_account: '2607******19',
          status_code: order.statusCode,
          merchant_reference: order.merchantReference,
          currency: order.currency,
          error: null, status: '200',
        });
      }

      respondJson(res, 404, { error: 'Not found on mock Pesapal server: ' + req.method + ' ' + url.pathname });
    });
  });

  return {
    server,
    listen: (port) => new Promise((resolve) => server.listen(port, '127.0.0.1', resolve)),
    close: () => new Promise((resolve) => server.close(resolve)),
    // Test control surface — lets a test simulate the outcome of a real
    // payment (student completed checkout / declined / bank reversed it)
    // without needing an actual browser to interact with Pesapal's UI.
    setOrderStatus: (orderTrackingId, statusCode) => {
      const order = orders.get(orderTrackingId);
      if (order) order.statusCode = statusCode;
    },
    getLastAuthBody: () => lastAuthBody,
    getRequestLog: () => requestLog,
    clearRequestLog: () => { requestLog = []; },
  };
}

module.exports = { createMockPesapalServer };
