import Image from "next/image";
import { SignOutButton } from "@/components/auth/SignOutButton";

export type HeaderUser = { name: string | null; email: string | null; image: string | null };

function initials(user: HeaderUser): string {
  const source = user.name ?? user.email ?? "?";
  return source
    .split(/[\s@.]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]!.toUpperCase())
    .join("");
}

export function UserMenu({ user }: { user: HeaderUser }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex items-center gap-2.5 rounded-full py-1 pr-3 pl-1">
        {user.image ? (
          <Image src={user.image} alt="" width={28} height={28} className="size-7 rounded-full ring-1 ring-border" />
        ) : (
          <span className="flex size-7 items-center justify-center rounded-full bg-accent text-xs font-medium text-accent-foreground">
            {initials(user)}
          </span>
        )}
        <span className="hidden text-sm font-medium sm:inline">{user.name ?? user.email}</span>
      </div>
      <SignOutButton />
    </div>
  );
}
