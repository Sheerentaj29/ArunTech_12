"use client";

import { useEffect, useState, useCallback } from "react";
import {
  Users,
  Plus,
  Pencil,
  UserCheck,
  UserX,
  Loader2,
  ShieldCheck,
  HardHat,
  Hourglass,
  KeyRound,
} from "lucide-react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Switch } from "@/components/ui/switch";
import { useAppStore } from "@/lib/store";
import { apiFetch } from "@/lib/api-client";
import { toast } from "sonner";

interface UserItem {
  id: string;
  email: string;
  name: string;
  role: string;
  active: boolean;
  accountStatus?: string;
  googleId?: string | null;
  /** True unless this is a Google-only account that never set a password.
   *  The stored credential itself is NEVER sent to the client. */
  passwordSet?: boolean;
  createdAt: string;
  _count: { pipelineInspections: number; approvedReports: number; auditLogs: number };
}

const ROLE_LABEL: Record<string, string> = {
  ADMIN: "Administrator",
  EMPLOYEE: "Employee",
  INSPECTOR: "Employee (legacy INSPECTOR)",
  APPROVER: "Administrator (legacy APPROVER)",
};

export function EmployeesView() {
  const { refreshKey, refresh } = useAppStore();
  const [users, setUsers] = useState<UserItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<UserItem | null>(null);
  // Profile fields only — the password is NOT part of this form. Editing a
  // user's details can therefore never read, display, or overwrite their
  // stored credential. Password changes go through the dedicated
  // "Reset Password" action (see resetTarget below).
  const [form, setForm] = useState({
    email: "",
    name: "",
    role: "EMPLOYEE",
    active: true,
  });
  // New-user credential state — kept in its own isolated state so it can
  // never leak into another user's form. Cleared whenever a dialog closes.
  const [newPw, setNewPw] = useState("");
  const [newPw2, setNewPw2] = useState("");
  // Dedicated reset-password state. resetTarget is the user whose password
  // is being reset; the fields start blank every time the dialog opens.
  const [resetTarget, setResetTarget] = useState<UserItem | null>(null);
  const [resetPw, setResetPw] = useState("");
  const [resetPw2, setResetPw2] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    apiFetch<{ items: UserItem[] }>("/api/users")
      .then((r) => setUsers(r.items))
      .catch((e) => toast.error(e.message))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load, refreshKey]);

  // Clear every credential field whenever a dialog closes, so no password
  // value ever survives in form state while switching between accounts.
  function closeDialogs() {
    setDialogOpen(false);
    setResetTarget(null);
    setNewPw("");
    setNewPw2("");
    setResetPw("");
    setResetPw2("");
  }

  function openNew() {
    setEditing(null);
    setForm({ email: "", name: "", role: "EMPLOYEE", active: true });
    setNewPw("");
    setNewPw2("");
    setDialogOpen(true);
  }

  function openEdit(u: UserItem) {
    setEditing(u);
    // Password intentionally absent — the field stays blank by design and
    // the saved credential is never retrieved from the backend.
    setForm({
      email: u.email,
      name: u.name,
      role: u.role,
      active: u.active,
    });
    setNewPw("");
    setNewPw2("");
    setDialogOpen(true);
  }

  function openReset(u: UserItem) {
    setResetTarget(u);
    setResetPw("");
    setResetPw2("");
  }

  async function save() {
    if (!form.email.trim() || !form.name.trim()) {
      toast.error("Email and name are required");
      return;
    }
    if (!editing) {
      // Creating a new account: a password is required, entered explicitly,
      // and confirmed. It is hashed server-side and never displayed again.
      if (!newPw || newPw.length < 6) {
        toast.error("Password must be at least 6 characters");
        return;
      }
      if (newPw !== newPw2) {
        toast.error("Passwords do not match");
        return;
      }
    }
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        email: form.email.trim(),
        name: form.name.trim(),
        role: form.role,
        active: form.active,
      };
      if (!editing) payload.password = newPw;
      if (editing) {
        await apiFetch(`/api/users/${editing.id}`, {
          method: "PUT",
          body: JSON.stringify(payload),
        });
        toast.success(`Updated ${form.email}`);
      } else {
        await apiFetch("/api/users", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        toast.success(`Created ${form.email}`);
      }
      closeDialogs();
      refresh();
      load();
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Save failed");
    } finally {
      setSaving(false);
    }
  }

  // The ONLY path that changes an existing user's password: an explicit,
  // deliberate admin action with a freshly entered password. Detail edits
  // never reach this function and never carry a password.
  async function resetPassword() {
    if (!resetTarget) return;
    if (!resetPw || resetPw.length < 6) {
      toast.error("Password must be at least 6 characters");
      return;
    }
    if (resetPw !== resetPw2) {
      toast.error("Passwords do not match");
      return;
    }
    setSaving(true);
    try {
      await apiFetch(`/api/users/${resetTarget.id}`, {
        method: "PUT",
        body: JSON.stringify({ password: resetPw }),
      });
      toast.success(`Password reset for ${resetTarget.email}`);
      closeDialogs();
      refresh();
      load();
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Password reset failed");
    } finally {
      setSaving(false);
    }
  }

  async function toggleActive(u: UserItem) {
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: "PUT",
        body: JSON.stringify({ active: !u.active }),
      });
      toast.success(`${u.active ? "Deactivated" : "Activated"} ${u.email}`);
      refresh();
      load();
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Update failed");
    }
  }

  // Approve a self-registered account (PENDING → ACTIVE). Until approved,
  // the user cannot sign in at all — registration (Sign Up or the legacy
  // Google flow) never grants access on its own and never grants a role
  // above Employee.
  async function approveAccount(u: UserItem) {
    try {
      await apiFetch(`/api/users/${u.id}`, {
        method: "PUT",
        body: JSON.stringify({ accountStatus: "ACTIVE" }),
      });
      toast.success(`Approved ${u.email} — they can now sign in`);
      refresh();
      load();
    } catch (e) {
      const err = e as { message?: string };
      toast.error(err.message ?? "Approval failed");
    }
  }

  // Status filter — defaults to "All" so every account stays visible and
  // reachable: a soft-deactivated account must never silently disappear
  // from the list (that read as "accounts vanished / can no longer log in").
  // Admins can still filter to just active accounts with one click.
  const [statusFilter, setStatusFilter] = useState<"active" | "all">("all");
  const visibleUsers = statusFilter === "active" ? users.filter((u) => u.active) : users;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight flex items-center gap-2">
            <Users className="h-6 w-6 text-amber-600" /> Employees
          </h1>
          <p className="text-sm text-muted-foreground">
            Manage employee accounts and roles. Admins can approve reports; employees
            can create and submit them.
          </p>
        </div>
        <Button onClick={openNew}>
          <Plus className="mr-2 h-4 w-4" /> New User
        </Button>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">
              {statusFilter === "active" ? "Active Users" : "All Users"} ({visibleUsers.length})
            </CardTitle>
            <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-1">
              <button
                type="button"
                onClick={() => setStatusFilter("active")}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${statusFilter === "active" ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700"}`}
              >
                Active
              </button>
              <button
                type="button"
                onClick={() => setStatusFilter("all")}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition-colors ${statusFilter === "all" ? "bg-white text-zinc-900 shadow-sm" : "text-zinc-500 hover:text-zinc-700"}`}
              >
                All
              </button>
            </div>
          </div>
          <CardDescription>
            Click any row to edit. Passwords are stored as secure one-way hashes —
            they are never displayed or retrieved; use the key button to reset a
            user&apos;s password. Inactive users are soft-deleted (their reports +
            audit history are preserved) — switch to &quot;All&quot; to re-enable them.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading && (
            <div className="flex items-center gap-2 p-8 text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading users...
            </div>
          )}
          {!loading && (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Email</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Password</TableHead>
                    <TableHead className="text-center">Reports</TableHead>
                    <TableHead className="text-center">Approved</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleUsers.map((u) => (
                    <TableRow key={u.id}>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {u.role === "ADMIN" || u.role === "APPROVER" ? (
                            <ShieldCheck className="h-3.5 w-3.5 text-amber-600" />
                          ) : (
                            <HardHat className="h-3.5 w-3.5 text-zinc-500" />
                          )}
                          <span className="text-sm font-medium">{u.name}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-xs font-mono">{u.email}</TableCell>
                      <TableCell>
                        <Badge
                          variant="outline"
                          className={
                            u.role === "ADMIN" || u.role === "APPROVER"
                              ? "border-amber-500 text-amber-700"
                              : "border-zinc-400 text-zinc-700"
                          }
                        >
                          {ROLE_LABEL[u.role] ?? u.role}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {u.passwordSet === false ? (
                          <Badge variant="outline" className="border-amber-500 text-amber-700">
                            Not set
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="border-emerald-500 text-emerald-700">
                            <KeyRound className="mr-1 h-3 w-3" /> Password Set
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">
                        {u._count.pipelineInspections}
                      </TableCell>
                      <TableCell className="text-center tabular-nums">
                        {u._count.approvedReports}
                      </TableCell>
                      <TableCell>
                        {u.active ? (
                          u.accountStatus === "PENDING" ? (
                            <Badge variant="outline" className="border-amber-500 text-amber-700">
                              <Hourglass className="mr-1 h-3 w-3" /> Pending approval
                            </Badge>
                          ) : (
                            <Badge variant="outline" className="border-emerald-500 text-emerald-700">
                              <UserCheck className="mr-1 h-3 w-3" /> Active
                            </Badge>
                          )
                        ) : (
                          <Badge variant="outline" className="border-zinc-400 text-zinc-500">
                            <UserX className="mr-1 h-3 w-3" /> Inactive
                          </Badge>
                        )}
                        {u.googleId && (
                          <span className="mt-1 block text-[10px] text-muted-foreground">
                            via Google
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </TableCell>
                      <TableCell>
                        <div className="flex gap-1">
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={() => openEdit(u)}>
                            <Pencil className="h-3 w-3" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 w-7 p-0"
                            title="Reset Password"
                            onClick={() => openReset(u)}
                          >
                            <KeyRound className="h-3 w-3" />
                          </Button>
                          {u.active && u.accountStatus === "PENDING" && (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-xs text-amber-700"
                              title="Approve this registered account"
                              onClick={() => approveAccount(u)}
                            >
                              <UserCheck className="mr-1 h-3 w-3" /> Approve
                            </Button>
                          )}
                          <AlertDialog>
                            <AlertDialogTrigger asChild>
                              <Button
                                variant="ghost"
                                size="sm"
                                className="h-7 px-2 text-xs"
                                title={u.active ? "Deactivate" : "Activate"}
                              >
                                {u.active ? "Deactivate" : "Activate"}
                              </Button>
                            </AlertDialogTrigger>
                            <AlertDialogContent>
                              <AlertDialogHeader>
                                <AlertDialogTitle>
                                  {u.active ? "Deactivate" : "Activate"} {u.email}?
                                </AlertDialogTitle>
                                <AlertDialogDescription>
                                  {u.active
                                    ? "The user will be signed out and can't log in. Their reports + audit history are preserved."
                                    : "The user will be able to log in again."}
                                </AlertDialogDescription>
                              </AlertDialogHeader>
                              <AlertDialogFooter>
                                <AlertDialogCancel>Cancel</AlertDialogCancel>
                                <AlertDialogAction onClick={() => toggleActive(u)}>
                                  Confirm
                                </AlertDialogAction>
                              </AlertDialogFooter>
                            </AlertDialogContent>
                          </AlertDialog>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Create / Edit dialog — profile details only. It deliberately has NO
          password field when editing: saved credentials are never retrieved,
          never displayed, and can never be overwritten by a detail update. */}
      <Dialog open={dialogOpen} onOpenChange={(open) => { if (!open) closeDialogs(); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? "Edit User" : "New User"}</DialogTitle>
            <DialogDescription>
              {editing
                ? "Update user details. The password is not shown or changed here — use the Reset Password action for that."
                : "Create a new employee or admin account."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>Name</Label>
              <Input
                value={form.name}
                autoComplete="off"
                onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Email</Label>
              <Input
                type="email"
                autoComplete="off"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={form.role} onValueChange={(v) => setForm((f) => ({ ...f, role: v }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="EMPLOYEE">Employee (create + submit reports)</SelectItem>
                  <SelectItem value="ADMIN">Administrator (approve + manage employees)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {editing ? (
              // Status-only view: never an input, never a stored value.
              <div className="space-y-2 rounded-md border bg-zinc-50 p-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Password</span>
                  {editing.passwordSet === false ? (
                    <Badge variant="outline" className="border-amber-500 text-amber-700">
                      Not set
                    </Badge>
                  ) : (
                    <Badge variant="outline" className="border-emerald-500 text-emerald-700">
                      <KeyRound className="mr-1 h-3 w-3" /> Password Set
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  Saved passwords are never retrieved or displayed. To set a new
                  password for this user, close this dialog and click the key
                  (Reset Password) button on their row.
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label>Password</Label>
                  <PasswordInput
                    autoComplete="new-password"
                    value={newPw}
                    onChange={(e) => setNewPw(e.target.value)}
                    placeholder="At least 6 characters"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Confirm Password</Label>
                  <PasswordInput
                    autoComplete="new-password"
                    value={newPw2}
                    onChange={(e) => setNewPw2(e.target.value)}
                    placeholder="Re-enter the password"
                  />
                </div>
              </>
            )}
            <div className="flex items-center gap-2">
              <Switch
                checked={form.active}
                onCheckedChange={(v) => setForm((f) => ({ ...f, active: v }))}
              />
              <Label className="text-sm">Active (can log in)</Label>
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={closeDialogs}>Cancel</Button>
            <Button onClick={save} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              {editing ? "Save" : "Create"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dedicated Reset Password dialog — the only way to change an existing
          user's password. Fields always start blank; nothing is ever loaded
          from the backend into them. autoComplete="new-password" prevents the
          browser from autofilling saved credentials into these inputs. */}
      <Dialog open={resetTarget !== null} onOpenChange={(open) => { if (!open) closeDialogs(); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <KeyRound className="h-4 w-4 text-amber-600" /> Reset Password
            </DialogTitle>
            <DialogDescription>
              Set a new password for <span className="font-mono">{resetTarget?.email}</span>.
              The current password is never shown and cannot be recovered — only replaced.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label>New Password</Label>
              <PasswordInput
                autoComplete="new-password"
                value={resetPw}
                onChange={(e) => setResetPw(e.target.value)}
                placeholder="At least 6 characters"
              />
            </div>
            <div className="space-y-2">
              <Label>Confirm New Password</Label>
              <PasswordInput
                autoComplete="new-password"
                value={resetPw2}
                onChange={(e) => setResetPw2(e.target.value)}
                placeholder="Re-enter the new password"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={closeDialogs}>Cancel</Button>
            <Button onClick={resetPassword} disabled={saving}>
              {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Reset Password
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
