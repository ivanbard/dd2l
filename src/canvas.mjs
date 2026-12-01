import { randomBytes } from 'node:crypto';
import { canvasRuntime } from '../ui/canvas-runtime.js';
import { validCanvasState } from '../ui/canvas-contract.js';

export function canvasDocument() {
  const nonce = randomBytes(24).toString('base64');
  return {
    policy: `sandbox allow-scripts; default-src 'none'; script-src 'nonce-${nonce}' 'unsafe-eval'; worker-src blob:; style-src 'unsafe-inline'; img-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>
      :root { color-scheme: dark; font-family: 'Segoe UI',system-ui,sans-serif; --surface:#222; --panel:#292929; --text:#e8e9e6; --muted:#bababa; --accent:#a7d7e5; --border:#555; --danger:#ffa8a8; color:var(--text); background:var(--surface); }
      * { box-sizing:border-box; } body { margin:0; overflow-wrap:anywhere; } #canvas { padding:16px 0; display:flow-root; }
      button,input:not([type=radio],[type=checkbox],[type=range]),select,textarea { font:inherit; color:inherit; background:var(--panel); border:1px solid var(--border); border-radius:6px; padding:8px 10px; }
      button { cursor:pointer; } button:hover { border-color:var(--accent); } :focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
      math[display=block] { margin-block:12px; } math { font-size:1.12em; }
      pre { white-space:pre-wrap; } svg { max-width:100%; } input,textarea,select { max-width:100%; }
      @media(prefers-reduced-motion:reduce) { *,*::before,*::after { animation:none!important; transition:none!important; } }
      </style><style id="generated-style"></style></head><body><main id="canvas"></main><script nonce="${nonce}">(${canvasRuntime.toString()})(${validCanvasState.toString()});</script></body></html>`,
  };
}
