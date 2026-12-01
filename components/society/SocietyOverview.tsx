"use client";

import React, { useState } from "react";
import { Users, MapPin, ShieldCheck, Building, AlertCircle } from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import {
  ORGANIZATION_TYPES,
  ORGANIZATION_TYPE_LABELS,
  type OrganizationInvitationRecord,
  type OrganizationMemberRecord,
  type OrganizationProfileInput,
  type OrganizationRecord,
  type OrganizationType,
} from "@/lib/domain/societyTypes";
import type { OrganizationMembershipStatus, OrganizationRole } from "@/lib/security/orgAuth";

interface SocietyOverviewProps {
  organization: OrganizationRecord | null;
  members: OrganizationMemberRecord[];
  invitations?: OrganizationInvitationRecord[];
  actorCallSign: string | null;
  isDemoMode: boolean;
  isSubmitting: boolean;
  onCreateOrganization: (input: OrganizationProfileInput) => Promise<{ ok: boolean; error?: string }>;
  onUpsertMember: (actorId: string, role: OrganizationRole) => Promise<{ ok: boolean; error?: string }>;
  onUpdateMember?: (
    memberId: string,
    patch: { role?: OrganizationRole; status?: OrganizationMembershipStatus }
  ) => Promise<{ ok: boolean; error?: string }>;
  onCreateInvitation?: (
    invitedEmail: string,
    role: OrganizationRole
  ) => Promise<{ ok: boolean; error?: string }>;
  onRevokeInvitation?: (inviteId: string) => Promise<{ ok: boolean; error?: string }>;
}

export const SocietyOverview: React.FC<SocietyOverviewProps> = ({
  organization,
  members,
  invitations = [],
  actorCallSign,
  isDemoMode,
  isSubmitting,
  onCreateOrganization,
  onUpsertMember,
  onUpdateMember,
  onCreateInvitation,
  onRevokeInvitation,
}) => {
  const [showCreateForm, setShowCreateForm] = useState(!organization);
  const [name, setName] = useState("");
  const [orgType, setOrgType] = useState<OrganizationType>("HOUSING_SOCIETY");
  const [address, setAddress] = useState("");
  const [city, setCity] = useState("");
  const [stateName, setStateName] = useState("");
  const [postalCode, setPostalCode] = useState("");
  const [expectedBuildingCount, setExpectedBuildingCount] = useState("");
  const [totalUnits, setTotalUnits] = useState("");
  const [propertyManagementInfo, setPropertyManagementInfo] = useState("");
  const [description, setDescription] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  const [newMemberActor, setNewMemberActor] = useState("");
  const [newMemberRole, setNewMemberRole] = useState<OrganizationRole>("FACILITY_MANAGER");
  const [memberError, setMemberError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<OrganizationRole>("MAINTENANCE_OPERATOR");
  const [inviteMessage, setInviteMessage] = useState<string | null>(null);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !address.trim() || !city.trim() || !stateName.trim() || !postalCode.trim()) {
      setFormError("All required fields (Name, Type, Address, City, State, Postal Code) must be filled.");
      return;
    }

    const res = await onCreateOrganization({
      name: name.trim(),
      orgType,
      address: address.trim(),
      city: city.trim(),
      state: stateName.trim(),
      postalCode: postalCode.trim(),
      primaryAdminActor: actorCallSign || "AUTHENTICATED_OWNER",
      expectedBuildingCount: expectedBuildingCount.trim() ? Number(expectedBuildingCount) : null,
      totalUnits: totalUnits.trim() ? Number(totalUnits) : null,
      propertyManagementInfo: propertyManagementInfo.trim() || null,
      description: description.trim() || null,
    });

    if (!res.ok) {
      setFormError(res.error || "Failed to register organization.");
      return;
    }
    setShowCreateForm(false);
    setName("");
    setAddress("");
    setCity("");
    setStateName("");
    setPostalCode("");
  };

  const handleMemberSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setMemberError(null);
    if (!newMemberActor.trim()) {
      setMemberError("Member operator call sign / actor ID is required.");
      return;
    }
    const res = await onUpsertMember(newMemberActor.trim(), newMemberRole);
    if (!res.ok) {
      setMemberError(res.error || "Failed to add/update member.");
      return;
    }
    setNewMemberActor("");
  };

  const inputClass =
    "w-full px-3 py-2 rounded bg-[#070b14] border border-slate-800 text-xs font-mono text-slate-100 placeholder-slate-500 focus:outline-none focus:border-cyan-500/60";
  const labelClass = "block text-[11px] font-mono text-slate-300 mb-1";

  return (
    <div className="space-y-4">
      {organization && (
        <GlassCard tone="elevated" className="p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 border-b border-slate-800/80 pb-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Building className="w-4 h-4 text-cyan-400" />
                <h3 className="text-base font-semibold text-slate-100">{organization.name}</h3>
                {isDemoMode && (
                  <Badge variant="amber" size="sm">
                    SYNTHETIC DEMO
                  </Badge>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-400">
                <span className="text-cyan-300">
                  {ORGANIZATION_TYPE_LABELS[organization.orgType]}
                </span>
                <span>•</span>
                <span className="inline-flex items-center gap-1">
                  <MapPin className="w-3 h-3 text-slate-500" />
                  {organization.address}, {organization.city}, {organization.state}{" "}
                  {organization.postalCode}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {organization.actorRole && (
                <Badge variant="emerald" size="sm">
                  <ShieldCheck className="w-3 h-3" />
                  <span>ROLE: {organization.actorRole}</span>
                </Badge>
              )}
              {!isDemoMode && (
                <Button
                  type="button"
                  size="sm"
                  variant="glass"
                  onClick={() => setShowCreateForm(!showCreateForm)}
                >
                  {showCreateForm ? "Hide Org Form" : "Register New Org"}
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
              <div className="text-[10px] text-slate-400 uppercase">Primary Admin</div>
              <div className="text-slate-100 font-semibold mt-0.5 truncate">
                {organization.primaryAdminActor}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
              <div className="text-[10px] text-slate-400 uppercase">Expected Buildings</div>
              <div className="text-slate-100 font-semibold mt-0.5">
                {organization.expectedBuildingCount ?? "Not specified"}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
              <div className="text-[10px] text-slate-400 uppercase">Total Units</div>
              <div className="text-slate-100 font-semibold mt-0.5">
                {organization.totalUnits ?? "Not specified"}
              </div>
            </div>
            <div className="p-2.5 rounded bg-[#080c16] border border-slate-800/80">
              <div className="text-[10px] text-slate-400 uppercase">Property Management</div>
              <div className="text-slate-100 font-semibold mt-0.5 truncate">
                {organization.propertyManagementInfo || "Self-managed"}
              </div>
            </div>
          </div>

          {organization.description && (
            <p className="text-xs text-slate-300 leading-relaxed">{organization.description}</p>
          )}
        </GlassCard>
      )}

      {/* Organization Registration Form */}
      {showCreateForm && (
        <GlassCard className="p-4 space-y-4">
          <div className="border-b border-slate-800/80 pb-2.5">
            <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-cyan-300">
              Register Housing Society / Organization (Atomic OWNER_ADMIN Creation)
            </h4>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Creator is automatically assigned OWNER_ADMIN in the same database transaction.
            </p>
          </div>

          {formError && (
            <div className="p-2.5 rounded bg-rose-950/35 border border-rose-500/40 text-xs font-mono text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{formError}</span>
            </div>
          )}

          <form onSubmit={(e) => void handleCreateSubmit(e)} className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className={labelClass}>Organization Name *</label>
                <input
                  type="text"
                  className={inputClass}
                  placeholder="e.g. Green Residency"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Organization Type *</label>
                <select
                  className={inputClass}
                  value={orgType}
                  onChange={(e) => setOrgType(e.target.value as OrganizationType)}
                >
                  {ORGANIZATION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {ORGANIZATION_TYPE_LABELS[t]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>Primary Administrator (Session Actor)</label>
                <input
                  type="text"
                  disabled
                  className={`${inputClass} opacity-65`}
                  value={actorCallSign || "Sign in required for DB save"}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="sm:col-span-2">
                <label className={labelClass}>Street / Location Address *</label>
                <input
                  type="text"
                  className={inputClass}
                  placeholder="e.g. Plot 14, EM Bypass Corridor"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>City *</label>
                <input
                  type="text"
                  className={inputClass}
                  placeholder="e.g. Kolkata"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={labelClass}>State *</label>
                  <input
                    type="text"
                    className={inputClass}
                    placeholder="West Bengal"
                    value={stateName}
                    onChange={(e) => setStateName(e.target.value)}
                  />
                </div>
                <div>
                  <label className={labelClass}>Postal Code *</label>
                  <input
                    type="text"
                    className={inputClass}
                    placeholder="700091"
                    value={postalCode}
                    onChange={(e) => setPostalCode(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className={labelClass}>Number of Buildings (Optional)</label>
                <input
                  type="number"
                  min="1"
                  className={inputClass}
                  value={expectedBuildingCount}
                  onChange={(e) => setExpectedBuildingCount(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Total Units (Optional)</label>
                <input
                  type="number"
                  min="1"
                  className={inputClass}
                  value={totalUnits}
                  onChange={(e) => setTotalUnits(e.target.value)}
                />
              </div>
              <div>
                <label className={labelClass}>Property Management Info (Optional)</label>
                <input
                  type="text"
                  className={inputClass}
                  value={propertyManagementInfo}
                  onChange={(e) => setPropertyManagementInfo(e.target.value)}
                />
              </div>
            </div>

            <div>
              <label className={labelClass}>Organization Description (Optional)</label>
              <input
                type="text"
                className={inputClass}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-2">
              {organization && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setShowCreateForm(false)}
                >
                  Cancel
                </Button>
              )}
              <Button type="submit" size="md" variant="primary" loading={isSubmitting}>
                Create Organization & Assign OWNER_ADMIN
              </Button>
            </div>
          </form>
        </GlassCard>
      )}

      {/* Organization Membership & Invitations (OWNER_ADMIN + FACILITY_MANAGER) */}
      {organization &&
        (organization.actorRole === "OWNER_ADMIN" ||
          organization.actorRole === "FACILITY_MANAGER") &&
        !isDemoMode && (
          <GlassCard className="p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800/80 pb-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-400" />
                <h4 className="text-xs font-mono font-bold uppercase tracking-wider text-slate-100">
                  {organization.actorRole === "OWNER_ADMIN"
                    ? `Organization Members (${members.length}) & Invitations`
                    : "Organization Invitations"}
                </h4>
              </div>
              <Badge variant="emerald" size="sm" dot={false}>
                {organization.actorRole} ACCESS
              </Badge>
            </div>

            {memberError && (
              <div className="p-2 rounded bg-rose-950/35 border border-rose-500/40 text-xs font-mono text-rose-200">
                {memberError}
              </div>
            )}

            {organization.actorRole === "OWNER_ADMIN" && (
              <>
                <div className="space-y-2">
                  {members.map((m) => {
                    const mStatus = m.status || "ACTIVE";
                    return (
                      <div
                        key={m.id}
                        className="px-3 py-2 rounded bg-[#080c16] border border-slate-800 text-xs font-mono flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-slate-100 font-semibold">
                            {m.displayName || m.actorId}
                          </span>
                          {m.emailMasked && (
                            <span className="text-slate-400">({m.emailMasked})</span>
                          )}
                          <span className="text-slate-500 text-[11px]">{m.actorId}</span>
                          <Badge variant="cyan" size="sm" dot={false}>
                            {m.role}
                          </Badge>
                          <Badge
                            variant={mStatus === "ACTIVE" ? "emerald" : "amber"}
                            size="sm"
                            dot={false}
                          >
                            {mStatus}
                          </Badge>
                        </div>

                        {onUpdateMember && (
                          <div className="flex items-center gap-1.5">
                            <select
                              aria-label={`Role for ${m.actorId}`}
                              value={m.role}
                              onChange={async (e) => {
                                setMemberError(null);
                                const res = await onUpdateMember(m.id, {
                                  role: e.target.value as OrganizationRole,
                                });
                                if (!res.ok) setMemberError(res.error || "Failed to update role.");
                              }}
                              className="px-2 py-1 rounded bg-[#070b14] border border-slate-800 text-[11px] font-mono text-slate-100"
                            >
                              <option value="OWNER_ADMIN">OWNER_ADMIN</option>
                              <option value="FACILITY_MANAGER">FACILITY_MANAGER</option>
                              <option value="MAINTENANCE_OPERATOR">MAINTENANCE_OPERATOR</option>
                              <option value="VIEWER">VIEWER</option>
                            </select>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={async () => {
                                setMemberError(null);
                                const nextStatus =
                                  mStatus === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
                                const res = await onUpdateMember(m.id, { status: nextStatus });
                                if (!res.ok) {
                                  setMemberError(res.error || "Failed to update member status.");
                                }
                              }}
                            >
                              {mStatus === "ACTIVE" ? "Suspend" : "Activate"}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={async () => {
                                setMemberError(null);
                                const res = await onUpdateMember(m.id, { status: "REVOKED" });
                                if (!res.ok) {
                                  setMemberError(res.error || "Failed to revoke membership.");
                                }
                              }}
                            >
                              Revoke
                            </Button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <form
                  onSubmit={(e) => void handleMemberSubmit(e)}
                  className="flex flex-wrap gap-2 pt-1 border-t border-slate-800/60"
                >
                  <input
                    type="text"
                    placeholder="Direct Actor ID / Call Sign (e.g. OBS-7041)"
                    value={newMemberActor}
                    onChange={(e) => setNewMemberActor(e.target.value)}
                    className="flex-1 min-w-[200px] px-3 py-1.5 rounded bg-[#070b14] border border-slate-800 text-xs font-mono text-slate-100"
                  />
                  <select
                    value={newMemberRole}
                    onChange={(e) => setNewMemberRole(e.target.value as OrganizationRole)}
                    className="px-3 py-1.5 rounded bg-[#070b14] border border-slate-800 text-xs font-mono text-slate-100"
                  >
                    <option value="FACILITY_MANAGER">FACILITY_MANAGER</option>
                    <option value="MAINTENANCE_OPERATOR">MAINTENANCE_OPERATOR</option>
                    <option value="VIEWER">VIEWER</option>
                    <option value="OWNER_ADMIN">OWNER_ADMIN</option>
                  </select>
                  <Button type="submit" size="sm" variant="secondary">
                    Assign Role
                  </Button>
                </form>
              </>
            )}

            {onCreateInvitation && (
              <div className="space-y-2.5 pt-2 border-t border-slate-800/60">
                <div className="text-[11px] font-mono uppercase tracking-wider text-cyan-300 font-semibold">
                  Invite Customer Member via Email
                </div>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    setInviteMessage(null);
                    setMemberError(null);
                    if (!inviteEmail.trim()) {
                      setMemberError("Invitee email address is required.");
                      return;
                    }
                    const res = await onCreateInvitation(inviteEmail.trim(), inviteRole);
                    if (!res.ok) {
                      setMemberError(res.error || "Failed to send invitation.");
                      return;
                    }
                    setInviteMessage(`Invitation queued for ${inviteEmail.trim()} (${inviteRole}).`);
                    setInviteEmail("");
                  }}
                  className="flex flex-wrap gap-2"
                >
                  <input
                    type="email"
                    placeholder="member@society.example"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    className="flex-1 min-w-[220px] px-3 py-1.5 rounded bg-[#070b14] border border-slate-800 text-xs font-mono text-slate-100"
                  />
                  <select
                    aria-label="Invitation Role"
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as OrganizationRole)}
                    className="px-3 py-1.5 rounded bg-[#070b14] border border-slate-800 text-xs font-mono text-slate-100"
                  >
                    {organization.actorRole === "OWNER_ADMIN" && (
                      <>
                        <option value="OWNER_ADMIN">OWNER_ADMIN</option>
                        <option value="FACILITY_MANAGER">FACILITY_MANAGER</option>
                      </>
                    )}
                    <option value="MAINTENANCE_OPERATOR">MAINTENANCE_OPERATOR</option>
                    <option value="VIEWER">VIEWER</option>
                  </select>
                  <Button type="submit" size="sm" variant="primary">
                    Send Invitation
                  </Button>
                </form>
                {inviteMessage && (
                  <div className="text-xs font-mono text-emerald-300">{inviteMessage}</div>
                )}

                {invitations.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {invitations.map((inv) => (
                      <div
                        key={inv.id}
                        className="px-2.5 py-1.5 rounded bg-[#070b14] border border-slate-800/80 text-[11px] font-mono flex flex-wrap items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-slate-200">{inv.invitedEmailMasked}</span>
                          <Badge variant="cyan" size="sm" dot={false}>
                            {inv.role}
                          </Badge>
                          <Badge
                            variant={inv.status === "PENDING" ? "amber" : "slate"}
                            size="sm"
                            dot={false}
                          >
                            {inv.status}
                          </Badge>
                        </div>
                        {inv.status === "PENDING" && onRevokeInvitation && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            onClick={async () => {
                              setMemberError(null);
                              const res = await onRevokeInvitation(inv.id);
                              if (!res.ok) setMemberError(res.error || "Failed to revoke invite.");
                            }}
                          >
                            Revoke Invite
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </GlassCard>
        )}
    </div>
  );
};
