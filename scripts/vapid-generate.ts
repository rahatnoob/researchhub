// Makes a VAPID key pair for push notifications: npm run vapid:generate
// Copy the three lines into Vercel → Settings → Environment Variables
// (and .env.production.local). The private key is a secret.
import { generateVAPIDKeys } from "web-push";

const keys = generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log("VAPID_SUBJECT=mailto:you@example.com   # change to a real address of yours");
