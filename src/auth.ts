import NextAuth from "next-auth"
import GitHub from "next-auth/providers/github"

const isProduction = process.env.NODE_ENV === "production";

if (!isProduction && process.env.AUTH_URL_DEV) {
  process.env.AUTH_URL = process.env.AUTH_URL_DEV;
}

interface ExtendedUser {
  id?: string;
  uuid?: string;
  username?: string;
  email?: string | null;
  isAdmin?: boolean;
}

function isUserAdmin(user?: ExtendedUser): boolean {
  if (!user) return false;

  const adminGithubId = process.env.ADMIN_GITHUB_ID?.trim();
  const adminEmail = process.env.ADMIN_EMAIL?.toLowerCase().trim();
  const adminUsername = process.env.ADMIN_GITHUB_USERNAME?.trim();

  if (adminGithubId && user.id === adminGithubId) {
    return true;
  }
  if (adminUsername && user.username === adminUsername) {
    return true;
  }
  if (adminEmail && user.email?.toLowerCase().trim() === adminEmail) {
    return true;
  }
  return false;
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [
    GitHub({
      clientId: isProduction ? process.env.AUTH_GITHUB_ID : (process.env.AUTH_GITHUB_ID_DEV || process.env.AUTH_GITHUB_ID),
      clientSecret: isProduction ? process.env.AUTH_GITHUB_SECRET : (process.env.AUTH_GITHUB_SECRET_DEV || process.env.AUTH_GITHUB_SECRET),
      profile(profile) {
        return {
          id: profile.id.toString(),
          name: profile.name,
          email: profile.email,
          image: profile.avatar_url,
          username: profile.login,
        }
      },
    }),
  ],
  callbacks: {
    session({ session, token }) {
      const sessionUser = session.user as ExtendedUser;
      if (typeof token?.username === "string") {
        sessionUser.username = token.username;
      }
      if (typeof token?.id === "string") {
        sessionUser.id = token.id;
      }
      if (typeof token?.sub === "string") {
        sessionUser.uuid = token.sub;
      }
      sessionUser.isAdmin = isUserAdmin(sessionUser);
      return session;
    },
    jwt({ token, profile }) {
      if (profile) {
        const ghProfile = profile as { login?: string; id?: string | number };
        if (ghProfile.login) {
          token.username = ghProfile.login;
        }
        if (ghProfile.id !== undefined) {
          token.id = String(ghProfile.id);
        }
      }
      return token;
    },
  },
  trustHost: true,
})

export async function isAuthorized(): Promise<boolean> {
  const session = await auth();
  const user = session?.user as ExtendedUser | undefined;
  return isUserAdmin(user);
}
