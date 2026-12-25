// =============================================================
// npm run demo:code — prints the current two-step login code for the
// seeded demo admin (admin@lab.test). Development only: the key is the
// fixed demo key from src/lib/demo.ts, which real accounts never use.
// =============================================================

import * as OTPAuth from "otpauth";
import { DEMO_ADMIN_TOTP_SECRET } from "../src/lib/demo";

const totp = new OTPAuth.TOTP({ secret: OTPAuth.Secret.fromBase32(DEMO_ADMIN_TOTP_SECRET), digits: 6, period: 30 });
const secondsLeft = 30 - (Math.floor(Date.now() / 1000) % 30);
console.log(`Code for admin@lab.test: ${totp.generate()}  (valid for ${secondsLeft} more seconds)`);
