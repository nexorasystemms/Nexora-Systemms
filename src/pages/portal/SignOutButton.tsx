import { useNavigate } from "react-router-dom";
import { tmuPortal } from "../../lib/tenants";
import { signOut } from "../../lib/supabase/auth";

export default function SignOutButton({
  className = "text-sm text-slate-600 hover:text-slate-900 transition",
}: {
  className?: string;
}) {
  const navigate = useNavigate();

  async function handleSignOut() {
    await signOut();
    navigate(tmuPortal.login);
  }

  return (
    <button
      onClick={handleSignOut}
      className={className}
    >
      Sign out
    </button>
  );
}
