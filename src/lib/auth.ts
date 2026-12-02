import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { headers } from "next/headers";
import { db, schema } from "./db";
import { APP_URL } from "./env";

export const auth = betterAuth({
  baseURL: APP_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  database: drizzleAdapter(db, { provider: "pg", schema }),
  emailAndPassword: { enabled: false },
  user: {
    additionalFields: {
      githubLogin: { type: "string", required: false, input: false },
    },
  },
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID ?? "",
      clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "",
      overrideUserInfoOnSignIn: true,
      mapProfileToUser: (profile) => ({ githubLogin: profile.login }),
    },
  },
  session: { expiresIn: 60 * 60 * 24 * 7 },
  rateLimit: { enabled: process.env.AUTH_RATE_LIMIT !== "off" },
  plugins: [nextCookies()],
});

export async function currentSession() {
  return auth.api.getSession({ headers: await headers() });
}
