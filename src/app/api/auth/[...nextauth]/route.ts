import NextAuth, { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { verifyCredentials } from "@/lib/auth/verify-credentials";

// OPTIMIZATION: Export authOptions so it can be used by getServerSession in server actions
// This prevents NextAuth from falling back to default session properties and allows us to read 
// token.shopId without executing a database lookup on every single admin request.
export const authOptions: NextAuthOptions = {
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" }
      },
      async authorize(credentials) {
        // Shared with the desktop sign-in: missing fields, lockout, failed attempts, ended demos.
        const user = await verifyCredentials(credentials?.email, credentials?.password);

        return { 
          id: user.id, 
          email: user.email,
          role: user.role,
          isSuperAdmin: user.isSuperAdmin,
          // Attach shop info to the session object
          shopId: user.shopUsers[0]?.shopId || null 
        };
      }
    })
  ],
  callbacks: {
    // Inject shopId, role, and isSuperAdmin into the JWT and Session
    async jwt({ token, user }: any) {
      if (user) {
        token.shopId = user.shopId;
        token.role = user.role;
        token.isSuperAdmin = user.isSuperAdmin;
      }
      return token;
    },
    async session({ session, token }: any) {
      if (token && session.user) {
        session.user.shopId = token.shopId;
        session.user.role = token.role;
        session.user.isSuperAdmin = token.isSuperAdmin;
      }
      return session;
    }
  },
  pages: {
    signIn: "/auth/login",
    error: "/auth/login" 
  },
  session: {
    strategy: "jwt",
  },
  secret: process.env.NEXTAUTH_SECRET,
};

const handler = NextAuth(authOptions);

export { handler as GET, handler as POST };