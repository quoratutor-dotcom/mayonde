// A real local HTTP server implementing Resend's documented send-email
// API contract (POST /emails, Authorization: Bearer <key>, JSON body with
// from/to/subject/html/text, JSON response with an "id") — same
// request/response shape documented at
// https://resend.com/docs/api-reference/emails/send-email.
//
// Same reasoning as mock-pesapal-server.js and the real local SMTP server
// used in the email tests: this proves the actual client code
// (backend/email/index.js sendViaResendApi) sends a genuinely well-formed
// HTTPS request and correctly parses a genuinely well-formed response —
// not that some mocked function was called with some arguments. It can't
// prove Resend's own live servers behave identically to their own docs,
// or that a real Resend account/API key works — same category of
// limitation already called out for real SMTP delivery and Pesapal.
const http = require('http');
const crypto = require('crypto');

function uid() { return 're_' + crypto.randomBytes(12).toString('hex'); }

function createMockResendServer() {
  let requestLog = [];
  let forcedStatus = null; // set to e.g. 401 to simulate a bad/revoked API key

  function respondJson(res, statusCode, body) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const url = new URL(req.url, 'http://localhost');
      let body = {};
      try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}; } catch (_) { /* ignore */ }
      requestLog.push({ method: req.method, path: url.pathname, body, headers: req.headers });

      if (url.pathname !== '/emails' || req.method !== 'POST') {
        return respondJson(res, 404, { message: 'Not found' });
      }

      if (forcedStatus) {
        return respondJson(res, forcedStatus, { message: 'Unauthorized — invalid API key', name: 'validation_error' });
      }

      const auth = req.headers.authorization || '';
      if (!auth.startsWith('Bearer ') || auth.slice(7).length === 0) {
        return respondJson(res, 401, { message: 'Missing or invalid API key', name: 'validation_error' });
      }
      if (!body.from || !body.to || !body.subject) {
        return respondJson(res, 422, { message: 'Missing required field(s)', name: 'validation_error' });
      }

      respondJson(res, 200, { id: uid() });
    });
  });

  return {
    server,
    getRequestLog: () => requestLog,
    resetLog: () => { requestLog = []; },
    setForcedStatus: (status) => { forcedStatus = status; },
  };
}

module.exports = { createMockResendServer };
