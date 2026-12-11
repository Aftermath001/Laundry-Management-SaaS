import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Check,
  ChevronDown,
  Loader2,
  MailPlus,
  Pencil,
  RefreshCw,
  Search,
  ShieldCheck,
  UserRoundPlus,
  UsersRound,
  X,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { AvatarInitials, EmptyState, PageHeading } from "@/components/shared";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { pageMetadata } from "@/lib/seo";
import { apiClient } from "@/services/api-client";
import { toast } from "sonner";

type Role = "owner" | "admin" | "manager" | "staff";
type Branch = { id: string; name: string; code?: string | null; status?: "active" | "inactive" };
type TeamMember = {
  member_id: string;
  user_id: string;
  email: string | null;
  full_name: string | null;
  role: Role;
  status: "active" | "suspended";
  created_at: string;
  branches: Branch[];
};
type Invitation = {
  id: string;
  email: string;
  role: Exclude<Role, "owner">;
  branch_id: string | null;
  branch_name: string;
  status: "pending" | "accepted" | "revoked" | "expired";
  expires_at: string;
  created_at: string;
};
type Business = { id: string; name: string };
type TeamRole = Exclude<Role, "owner">;

const roleLabels: Record<Role, string> = {
  owner: "Business Owner",
  admin: "Business Administrator",
  manager: "Branch Manager",
  staff: "Staff",
};

const roleOptions: { value: TeamRole; label: string }[] = [
  { value: "admin", label: "Business Administrator" },
  { value: "manager", label: "Branch Manager" },
  { value: "staff", label: "Staff" },
];

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase();
}

export function EmployeesPage() {
  const [business, setBusiness] = useState<Business | null>(null);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [canManageAdmins, setCanManageAdmins] = useState(false);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<TeamRole>("staff");
  const [inviteBranch, setInviteBranch] = useState("");
  const [editingMember, setEditingMember] = useState<TeamMember | null>(null);
  const [editRole, setEditRole] = useState<TeamRole>("staff");
  const [editBranchIds, setEditBranchIds] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    async function loadTeam() {
      setLoading(true);
      try {
        const businessResponse = await apiClient.get<{ businesses: Business[] }>("/v1/businesses");
        const currentBusiness = businessResponse.businesses?.[0];
        if (!currentBusiness) {
          if (active) {
            setBusiness(null);
            setMembers([]);
            setInvitations([]);
            setBranches([]);
          }
          return;
        }
        const [teamResponse, invitationResponse, branchResponse, identityResponse] =
          await Promise.all([
            apiClient.get<{ members: TeamMember[] }>(
              `/v1/businesses/${currentBusiness.id}/team-members`,
            ),
            apiClient.get<{ invitations: Invitation[] }>(
              `/v1/businesses/${currentBusiness.id}/invitations`,
            ),
            apiClient.get<{ branches: Branch[] }>(`/v1/businesses/${currentBusiness.id}/branches`),
            apiClient.get<{ authorization?: { primary_role?: string } }>("/v1/auth/me"),
          ]);
        if (!active) return;
        setBusiness(currentBusiness);
        setMembers(teamResponse.members ?? []);
        setInvitations(invitationResponse.invitations ?? []);
        setBranches((branchResponse.branches ?? []).filter((branch) => branch.status === "active"));
        setCanManageAdmins(identityResponse.authorization?.primary_role === "owner");
      } catch (error) {
        if (active) {
          toast.error(error instanceof Error ? error.message : "Unable to load team members.");
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadTeam();
    return () => {
      active = false;
    };
  }, []);

  const filteredMembers = useMemo(
    () =>
      members.filter((member) => {
        const memberName = member.full_name || member.email || "Team member";
        const branchNames = member.branches.map((branch) => branch.name).join(" ");
        const matchesQuery = `${memberName} ${member.email ?? ""} ${branchNames}`
          .toLowerCase()
          .includes(query.toLowerCase());
        return matchesQuery && (roleFilter === "all" || member.role === roleFilter);
      }),
    [members, query, roleFilter],
  );

  const activeCount = members.filter((member) => member.status === "active").length;
  const pendingInvitations = invitations.filter((invitation) => invitation.status === "pending");

  async function refreshTeam() {
    if (!business) return;
    try {
      const [teamResponse, invitationResponse] = await Promise.all([
        apiClient.get<{ members: TeamMember[] }>(`/v1/businesses/${business.id}/team-members`),
        apiClient.get<{ invitations: Invitation[] }>(`/v1/businesses/${business.id}/invitations`),
      ]);
      setMembers(teamResponse.members ?? []);
      setInvitations(invitationResponse.invitations ?? []);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to refresh team data.");
    }
  }

  async function inviteEmployee(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!business || !email.trim()) {
      toast.error("Complete the invitation details first.");
      return;
    }
    if (inviteRole !== "admin" && !inviteBranch) {
      toast.error("Select a branch for this team member.");
      return;
    }
    setSaving(true);
    try {
      const result = await apiClient.post<{
        invitation_url?: string;
        message: string;
      }>(`/v1/businesses/${business.id}/invitations`, {
        email: email.trim(),
        role: inviteRole,
        branch_id: inviteRole === "admin" ? null : inviteBranch,
      });
      if (result.invitation_url) {
        try {
          await navigator.clipboard.writeText(result.invitation_url);
          toast.success("Invitation link created and copied. Send it to the team member.");
        } catch {
          window.prompt(
            "Copy this invitation link and send it to the team member:",
            result.invitation_url,
          );
        }
      } else {
        toast.success(result.message);
      }
      setEmail("");
      setInviteRole("staff");
      setInviteBranch("");
      setInviteOpen(false);
      await refreshTeam();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to create invitation.");
    } finally {
      setSaving(false);
    }
  }

  function openEdit(member: TeamMember) {
    setEditingMember(member);
    setEditRole(member.role === "owner" ? "staff" : member.role);
    setEditBranchIds(member.branches.map((branch) => branch.id));
    setEditOpen(true);
  }

  async function saveMemberAccess(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!business || !editingMember) return;
    if (editRole !== "admin" && editBranchIds.length === 0) {
      toast.error("Assign at least one branch to this role.");
      return;
    }
    setSaving(true);
    try {
      await apiClient.patch(
        `/v1/businesses/${business.id}/team-members/${editingMember.member_id}/access`,
        {
          role: editRole,
          branch_ids: editRole === "admin" ? [] : editBranchIds,
        },
      );
      toast.success("Team member access updated.");
      setEditOpen(false);
      setEditingMember(null);
      await refreshTeam();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update team access.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleMemberStatus(member: TeamMember) {
    if (!business) return;
    const nextStatus = member.status === "active" ? "suspended" : "active";
    const action = nextStatus === "suspended" ? "suspend" : "reactivate";
    if (
      !window.confirm(
        `${action === "suspend" ? "Suspend" : "Reactivate"} ${member.full_name || member.email || "this member"}?`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      await apiClient.patch(
        `/v1/businesses/${business.id}/team-members/${member.member_id}/status`,
        { status: nextStatus },
      );
      toast.success(`Team member ${nextStatus === "active" ? "reactivated" : "suspended"}.`);
      await refreshTeam();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to update member status.");
    } finally {
      setSaving(false);
    }
  }

  async function revokeInvitation(invitation: Invitation) {
    if (!business) return;
    if (!window.confirm(`Revoke the invitation sent to ${invitation.email}?`)) return;
    setSaving(true);
    try {
      await apiClient.patch(
        `/v1/businesses/${business.id}/invitations/${invitation.id}/revoke`,
        {},
      );
      toast.success("Invitation revoked.");
      await refreshTeam();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to revoke invitation.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell>
      <PageHeading
        eyebrow="People & access"
        title="Team members"
        description="Manage business memberships, roles, branch assignments, and invitations."
        action={
          <div className="flex gap-2">
            <Button
              variant="outline"
              className="h-9"
              onClick={() => void refreshTeam()}
              disabled={loading || saving}
            >
              <RefreshCw className="size-4" /> Refresh
            </Button>
            <Button
              className="h-9"
              onClick={() => setInviteOpen(true)}
              disabled={!business || loading}
            >
              <UserRoundPlus className="size-4" /> Invite member
            </Button>
          </div>
        }
      />

      {business && (
        <p className="mb-4 text-xs text-muted-foreground">
          Business: <span className="font-medium text-foreground">{business.name}</span>
        </p>
      )}

      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-4">
          <span className="grid size-9 place-items-center rounded-md bg-secondary text-primary">
            <UsersRound className="size-4" />
          </span>
          <div>
            <p className="text-xl font-semibold">{loading ? "—" : members.length}</p>
            <p className="text-[11px] text-muted-foreground">Team members</p>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-lg border border-border bg-card p-4">
          <span className="grid size-9 place-items-center rounded-md bg-success/10 text-success">
            <Check className="size-4" />
          </span>
          <div>
            <p className="text-xl font-semibold">{loading ? "—" : activeCount}</p>
            <p className="text-[11px] text-muted-foreground">Active members</p>
          </div>
        </div>
        <div className="col-span-2 flex items-center gap-3 rounded-lg border border-border bg-card p-4 sm:col-span-1">
          <span className="grid size-9 place-items-center rounded-md bg-chart-3/15 text-warning">
            <MailPlus className="size-4" />
          </span>
          <div>
            <p className="text-xl font-semibold">{loading ? "—" : pendingInvitations.length}</p>
            <p className="text-[11px] text-muted-foreground">Invitations pending</p>
          </div>
        </div>
      </div>

      <section className="rounded-lg border border-border bg-card shadow-[0_1px_2px_0_var(--color-border)]">
        <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
          <div>
            <h2 className="text-sm font-semibold">Business members</h2>
            <p className="mt-1 text-xs text-muted-foreground">Live memberships and branch access</p>
          </div>
          <div className="flex flex-col gap-2 min-[480px]:flex-row">
            <label className="relative flex-1 min-[480px]:w-56">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label="Search team members"
                placeholder="Search team"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                className="h-9 pl-9 text-xs"
              />
            </label>
            <label className="relative">
              <select
                aria-label="Filter by role"
                value={roleFilter}
                onChange={(event) => setRoleFilter(event.target.value)}
                className="h-9 w-full appearance-none rounded-md border border-input bg-background pl-3 pr-8 text-xs outline-none focus:ring-2 focus:ring-ring min-[480px]:w-52"
              >
                <option value="all">All roles</option>
                {Object.entries(roleLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            </label>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading team members…
          </div>
        ) : !business ? (
          <EmptyState
            title="No business found"
            message="Your account is not linked to an active business."
          />
        ) : filteredMembers.length === 0 ? (
          <EmptyState title="No team members found" message="Try another search or role filter." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-left">
              <thead>
                <tr className="border-b border-border bg-muted/40 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                  <th className="px-5 py-3">Team member</th>
                  <th className="px-3 py-3">Role</th>
                  <th className="px-3 py-3">Branch assignment</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredMembers.map((member) => {
                  const memberName = member.full_name || member.email || "Team member";
                  const branchLabel =
                    member.role === "owner" || member.role === "admin"
                      ? "All branches"
                      : member.branches.map((branch) => branch.name).join(", ") ||
                        "No branch assigned";
                  return (
                    <tr
                      key={member.member_id}
                      className="border-b border-border last:border-0 hover:bg-muted/30"
                    >
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-3">
                          <AvatarInitials name={memberName} initials={initials(memberName)} />
                          <div>
                            <p className="text-xs font-semibold">{memberName}</p>
                            <p className="mt-1 text-[10px] text-muted-foreground">
                              {member.email ?? "No email available"}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-3.5">
                        <span className="inline-flex items-center gap-1.5 text-xs">
                          <ShieldCheck className="size-3.5 text-primary" />{" "}
                          {roleLabels[member.role]}
                        </span>
                      </td>
                      <td className="max-w-[240px] px-3 py-3.5 text-xs text-muted-foreground">
                        {branchLabel}
                      </td>
                      <td className="px-3 py-3.5">
                        <span
                          className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${member.status === "active" ? "text-success" : "text-muted-foreground"}`}
                        >
                          <span
                            className={`size-1.5 rounded-full ${member.status === "active" ? "bg-success" : "bg-muted-foreground"}`}
                          />
                          {member.status === "active" ? "Active" : "Suspended"}
                        </span>
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        {member.role === "owner" ||
                        (member.role === "admin" && !canManageAdmins) ? (
                          <span className="text-[11px] text-muted-foreground">Protected owner</span>
                        ) : (
                          <div className="inline-flex items-center gap-1">
                            <Button
                              variant="outline"
                              size="sm"
                              disabled={saving}
                              onClick={() => openEdit(member)}
                            >
                              <Pencil className="size-3.5" /> Edit access
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={saving}
                              onClick={() => void toggleMemberStatus(member)}
                            >
                              {member.status === "active" ? (
                                <X className="size-3.5" />
                              ) : (
                                <Check className="size-3.5" />
                              )}
                              {member.status === "active" ? "Suspend" : "Reactivate"}
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <div className="border-t border-border px-5 py-3 text-[11px] text-muted-foreground">
          Showing {filteredMembers.length} of {members.length} business members
        </div>
      </section>

      <section className="mt-5 rounded-lg border border-border bg-card">
        <div className="border-b border-border p-4 sm:px-5">
          <h2 className="text-sm font-semibold">Invitations</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Track pending invitations and revoke unused links.
          </p>
        </div>
        {loading ? (
          <div className="p-6 text-sm text-muted-foreground">Loading invitations…</div>
        ) : invitations.length === 0 ? (
          <EmptyState title="No invitations yet" message="New team invitations will appear here." />
        ) : (
          <div className="divide-y divide-border">
            {invitations.map((invitation) => (
              <div
                key={invitation.id}
                className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5"
              >
                <div>
                  <p className="text-xs font-semibold">{invitation.email}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    {roleLabels[invitation.role]} · {invitation.branch_name} · Expires{" "}
                    {new Date(invitation.expires_at).toLocaleDateString()}
                  </p>
                  <p className="mt-1 text-[10px] capitalize text-muted-foreground">
                    Status: {invitation.status}
                  </p>
                </div>
                {invitation.status === "pending" && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={saving}
                    onClick={() => void revokeInvitation(invitation)}
                  >
                    Revoke invitation
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="mt-5 flex items-center gap-3 rounded-lg border border-border bg-card p-4">
        <span className="grid size-9 place-items-center rounded-md bg-primary/10 text-primary">
          <ShieldCheck className="size-4" />
        </span>
        <div>
          <p className="text-xs font-semibold">Role-based access is enforced by the API</p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            Owners control administrators. Administrators manage branch managers and staff. Branch
            assignments are checked server-side.
          </p>
        </div>
      </div>

      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite a team member</DialogTitle>
            <DialogDescription>
              The recipient must register with the invited email address before access is granted.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={inviteEmployee} className="space-y-4">
            <label className="block space-y-1.5 text-xs font-medium">
              Email address
              <Input
                required
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@business.com"
              />
            </label>
            <label className="block space-y-1.5 text-xs font-medium">
              Role
              <select
                value={inviteRole}
                onChange={(event) => setInviteRole(event.target.value as TeamRole)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
              >
                {roleOptions
                  .filter((option) => option.value !== "admin" || canManageAdmins)
                  .map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
              </select>
            </label>
            {inviteRole !== "admin" && (
              <label className="block space-y-1.5 text-xs font-medium">
                Branch
                <select
                  required
                  value={inviteBranch}
                  onChange={(event) => setInviteBranch(event.target.value)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="">Select a branch</option>
                  {branches.map((branch) => (
                    <option key={branch.id} value={branch.id}>
                      {branch.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving || !business}>
                <MailPlus className="size-4" />{" "}
                {saving ? "Creating invitation…" : "Create invitation link"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit team access</DialogTitle>
            <DialogDescription>
              Update the member's business role and branch assignments. Changes take effect
              immediately.
            </DialogDescription>
          </DialogHeader>
          {editingMember && (
            <form onSubmit={saveMemberAccess} className="space-y-4">
              <p className="text-xs text-muted-foreground">
                {editingMember.full_name || editingMember.email}
              </p>
              <label className="block space-y-1.5 text-xs font-medium">
                Role
                <select
                  value={editRole}
                  onChange={(event) => setEditRole(event.target.value as TeamRole)}
                  className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring"
                >
                  {roleOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {editRole !== "admin" && (
                <fieldset className="space-y-2">
                  <legend className="text-xs font-medium">Branch assignments</legend>
                  {branches.map((branch) => (
                    <label key={branch.id} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        checked={editBranchIds.includes(branch.id)}
                        onChange={(event) =>
                          setEditBranchIds((current) =>
                            event.target.checked
                              ? [...current, branch.id]
                              : current.filter((id) => id !== branch.id),
                          )
                        }
                      />
                      {branch.name}
                    </label>
                  ))}
                </fieldset>
              )}
              {editRole === "admin" && (
                <p className="text-xs text-muted-foreground">
                  Administrators have access to all branches.
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving ? "Saving…" : "Save access"}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </AppShell>
  );
}

export const Route = createFileRoute("/employees")({
  head: () => ({
    meta: pageMetadata(
      "Team members",
      "Manage LaundryFlow business memberships, roles, invitations, and branch access.",
    ),
  }),
  component: EmployeesPage,
});
