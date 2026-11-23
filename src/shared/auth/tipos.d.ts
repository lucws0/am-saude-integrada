import "next-auth";
import "next-auth/jwt";

declare module "next-auth" {
  interface User {
    sessaoId?: string;
  }
  interface Session {
    user: { id: string; name: string };
  }
}
declare module "next-auth/jwt" {
  interface JWT {
    sid?: string;
  }
}
