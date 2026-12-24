import { config } from "../config.js";

export interface OtpSender {
  /** Development senders reveal the code to the client so you can log in without SMS. */
  revealsCode: boolean;
  /** Overrides the random code. Only for private testing. */
  fixedCode?: string;
  send(phone: string, code: string): Promise<void>;
}

const consoleSender: OtpSender = {
  revealsCode: true,
  async send(phone, code) {
    console.log(`[otp] ${phone}: ${code}`);
  },
};

// Private testing on a public server without SMS: every login uses one secret PIN that you share with your testers.
// Whoever knows the PIN can log in as any mobile number, so replace this with real SMS before customers use the app.
const pinSender: OtpSender = {
  revealsCode: false,
  fixedCode: config.testPin,
  async send() {},
};
if (config.otpProvider === "pin" && (!/^\d{6}$/.test(config.testPin) || /^(\d)\1+$|^123456$/.test(config.testPin)))
  throw new Error("OTP_PROVIDER=pin needs TEST_PIN: 6 digits that are hard to guess");

// To go live: write an OtpSender that calls your SMS provider (MSG91, Twilio, ...), with
// revealsCode: false, add it here, and set OTP_PROVIDER to its key.
const senders: Record<string, OtpSender> = { console: consoleSender, pin: pinSender };

const chosen = senders[config.otpProvider];
if (!chosen) throw new Error(`Unknown OTP_PROVIDER "${config.otpProvider}"`);
if (config.isProd && chosen.revealsCode)
  throw new Error("OTP_PROVIDER=console is not allowed in production: use OTP_PROVIDER=pin for testing, or add an SMS provider in src/services/otpSender.ts");
export const otpSender = chosen;
