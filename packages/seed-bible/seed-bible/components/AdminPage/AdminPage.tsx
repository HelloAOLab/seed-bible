import { RegistryPanel, canSubmit } from "../Registry/RegistryPanel";
import "./AdminPage.css";
import { useSignal } from "@preact/signals";
import { useEffect } from "preact/hooks";
import type { SeedBibleState } from "../../managers/SeedBibleStateManager";
import { AdminError } from "../../managers/AdminManager";
import type { StudioMember, StudioRole } from "../../managers/OsManager";
import { useI18n } from "../../i18n/I18nManager";
import { MaterialIcon } from "../icons";
import { Button } from "../Button/Button";
import { IconButton } from "../IconButton/IconButton";
import { TextInput } from "../TextField/TextField";
import { Select } from "../Select/Select";
import { EmptyState } from "../EmptyState/EmptyState";
import { LoadingStatus } from "../LoadingStatus/LoadingStatus";
import { openConfirmDeleteModal } from "../ConfirmDeleteModal/ConfirmDeleteModal";
import { parseUserId } from "../FriendsPane/friendLinks";
import { VerifiedExtensionsSection } from "./VerifiedExtensionsSection";
import { SectionNavItem, SectionPage } from "../SectionPage/SectionPage";

export const ADMIN_PANE_ID = "admin-pane";

type Translate = ReturnType<typeof useI18n>["t"];
type Section = "overview" | "admins" | "verified" | "submissions";

const SECTIONS: { id: Section; icon: string }[] = [
  { id: "overview", icon: "dashboard" },
  { id: "admins", icon: "admin_panel_settings" },
  { id: "submissions", icon: "extension" },
  { id: "verified", icon: "verified" },
];

/** Pane header title. A component so it can call `useI18n`. */
export function AdminPaneTitle() {
  const { t } = useI18n();
  return <>{t("admin-title", { defaultValue: "Admin" })}</>;
}

function sectionLabel(t: Translate, section: Section): string {
  switch (section) {
    case "overview":
      return t("admin-section-overview", { defaultValue: "Overview" });
    case "admins":
      return t("admin-section-admins", { defaultValue: "Users" });
    case "submissions":
      return t("admin-submissions", { defaultValue: "Extension submissions" });
    case "verified":
      return t("admin-section-verified", {
        defaultValue: "Verified extensions",
      });
  }
}

function roleLabel(t: Translate, role: StudioRole): string {
  return role === "admin"
    ? t("admin-role-admin", { defaultValue: "Admin" })
    : t("admin-role-member", { defaultValue: "Member" });
}

function adminErrorMessage(t: Translate, error: unknown): string {
  const code = error instanceof AdminError ? error.code : null;
  if (code === "user_not_found") {
    return t("admin-error-user-not-found", {
      defaultValue:
        "No Seed Bible account has that user ID. Check that it was copied in full.",
    });
  }
  if (code === "not_authorized") {
    return t("admin-error-not-authorized", {
      defaultValue: "Only an Admin can do that.",
    });
  }
  return t("admin-error-failed", {
    defaultValue: "Something went wrong. Please try again.",
  });
}

/**
 * The full-screen Admin page. Only members of the admin studio see its
 * content; everyone else gets a "no access" screen.
 */
export function AdminPage(props: { state: SeedBibleState }) {
  const { state } = props;
  const { t } = useI18n();
  const section = useSignal<Section>("overview");
  const access = state.admin.access.value;

  if (access === "checking") {
    return (
      <div className="sb-section-page sb-admin-page-centered">
        <LoadingStatus>
          {t("admin-checking-access", {
            defaultValue: "Checking your access…",
          })}
        </LoadingStatus>
      </div>
    );
  }

  if (access === "none") {
    return (
      <div className="sb-section-page sb-admin-page-centered">
        <EmptyState
          size="panel"
          icon="lock"
          title={t("admin-no-access-title", {
            defaultValue: "You don't have access",
          })}
        >
          {t("admin-no-access-hint", {
            defaultValue:
              "This page is only for the Seed Bible team. Ask an Admin to add you.",
          })}
        </EmptyState>
      </div>
    );
  }

  const moderate = access === "admin" && canSubmit(state);
  return (
    <SectionPage
      className="sb-admin-page"
      navClassName="sb-admin-page-nav"
      navLabel={t("admin-title", { defaultValue: "Admin" })}
      mainClassName="sb-admin-page-main"
      nav={SECTIONS.filter((x) => x.id !== "submissions" || moderate).map(
        ({ id, icon }) => (
          <SectionNavItem
            key={id}
            className="sb-admin-page-nav-item"
            icon={icon}
            label={sectionLabel(t, id)}
            selected={section.value === id}
            onClick={() => {
              section.value = id;
            }}
          />
        )
      )}
    >
      <h2 className="sb-admin-page-heading">
        {sectionLabel(t, section.value)}
      </h2>
      {section.value === "overview" && (
        <OverviewSection onManageAdmins={() => (section.value = "admins")} />
      )}
      {section.value === "admins" && <AdminUsersSection state={state} />}
      {section.value === "submissions" && moderate && (
        <RegistryPanel state={state} admin />
      )}
      {section.value === "verified" && (
        <VerifiedExtensionsSection state={state} />
      )}
    </SectionPage>
  );
}

/** Placeholder figures: nothing reports these yet. */
function OverviewSection(props: { onManageAdmins: () => void }) {
  const { t } = useI18n();
  const stats = [
    {
      icon: "group",
      label: t("admin-stat-readers", { defaultValue: "Readers this week" }),
    },
    {
      icon: "extension",
      label: t("admin-stat-extensions", {
        defaultValue: "Extensions awaiting review",
      }),
    },
    {
      icon: "flag",
      label: t("admin-stat-reports", { defaultValue: "Open reports" }),
    },
  ];
  return (
    <>
      <p className="sb-admin-page-intro">
        {t("admin-overview-intro", {
          defaultValue:
            "A starting point for running Seed Bible. The figures below are placeholders until they're connected.",
        })}
      </p>
      <ul className="sb-admin-stats">
        {stats.map((stat) => (
          <li key={stat.icon} className="sb-admin-stat">
            <MaterialIcon aria-hidden="true">{stat.icon}</MaterialIcon>
            <span className="sb-admin-stat-value">—</span>
            <span className="sb-admin-stat-label">{stat.label}</span>
          </li>
        ))}
      </ul>
      <Button icon="admin_panel_settings" onClick={props.onManageAdmins}>
        {t("admin-manage-admins", { defaultValue: "Manage users" })}
      </Button>
    </>
  );
}

function AdminUsersSection(props: { state: SeedBibleState }) {
  const { state } = props;
  const { admin, login } = state;
  const { t } = useI18n();
  const userIdInput = useSignal("");
  const parsedId = parseUserId(userIdInput.value);
  const idLooksWrong = userIdInput.value.trim() !== "" && !parsedId;
  const role = useSignal<StudioRole>("member");
  const adding = useSignal(false);
  const canManage = admin.canManageAdmins.value;
  const members = admin.members.value;

  useEffect(() => {
    void admin.refreshMembers();
  }, [login.userId.value]);

  const add = async (event: Event) => {
    event.preventDefault();
    const newUserId = parseUserId(userIdInput.value);
    if (!newUserId) {
      return;
    }
    adding.value = true;
    try {
      await admin.addAdmin(newUserId, role.value);
      userIdInput.value = "";
      const added = admin.members
        .peek()
        ?.find((member) => member.userId === newUserId);
      state.app.toast(
        t("admin-added", {
          name: added?.name || added?.email || newUserId,
          defaultValue: "Added {{name}}",
        })
      );
    } catch (error) {
      console.error("Failed to add an admin:", error);
      state.app.toast(adminErrorMessage(t, error));
    } finally {
      adding.value = false;
    }
  };

  const confirmRemove = (member: StudioMember) => {
    const name = member.name || member.email || member.userId;
    openConfirmDeleteModal(state.modals, {
      id: `remove-admin-${member.userId}`,
      title: {
        key: "admin-remove-confirm-title",
        defaultValue: "Remove from the Admin page?",
      },
      message: (t) =>
        t("admin-remove-confirm-message", {
          name,
          defaultValue:
            "{{name}} will no longer be able to open the Admin page.",
        }),
      onConfirm: () => admin.removeAdmin(member.userId),
      failedMessage: (t) => adminErrorMessage(t, null),
      toast: state.app.toast,
    });
  };

  return (
    <>
      <p className="sb-admin-page-intro">
        {t("admin-users-intro", {
          defaultValue:
            "Everyone here can open the Admin page. Admins can also add and remove people; Members can't.",
        })}
      </p>

      {canManage && (
        <form className="sb-admin-add" onSubmit={(e) => void add(e)}>
          <label className="sb-admin-add-label" htmlFor="sb-admin-add-id">
            {t("admin-add", { defaultValue: "Add someone" })}
          </label>
          <div className="sb-admin-add-row">
            <TextInput
              id="sb-admin-add-id"
              className="sb-admin-add-id"
              autoComplete="off"
              spellcheck={false}
              placeholder={t("admin-add-id-placeholder", {
                defaultValue: "Their user ID",
              })}
              invalid={idLooksWrong}
              aria-describedby="sb-admin-add-hint"
              value={userIdInput.value}
              onValueInput={(value) => {
                userIdInput.value = value;
              }}
            />
            <Select
              aria-label={t("admin-role", { defaultValue: "Role" })}
              value={role.value}
              onValueChange={(value) => {
                role.value = value as StudioRole;
              }}
            >
              <option value="member">{roleLabel(t, "member")}</option>
              <option value="admin">{roleLabel(t, "admin")}</option>
            </Select>
            <Button
              type="submit"
              variant="primary"
              icon="person_add"
              loading={adding.value}
              disabled={!parsedId}
            >
              {t("admin-add-button", { defaultValue: "Add" })}
            </Button>
          </div>
          <p
            id="sb-admin-add-hint"
            className="sb-admin-add-hint"
            data-invalid={idLooksWrong || undefined}
          >
            {idLooksWrong
              ? t("admin-add-id-invalid", {
                  defaultValue: "That doesn't look like a user ID.",
                })
              : t("admin-add-id-hint", {
                  defaultValue:
                    "They can copy their user ID from their Friends screen.",
                })}
          </p>
        </form>
      )}

      {admin.membersLoadFailed.value ? (
        <EmptyState
          role="alert"
          action={
            <Button onClick={() => void admin.refreshMembers()}>
              {t("admin-retry", { defaultValue: "Try again" })}
            </Button>
          }
        >
          {t("admin-users-load-failed", {
            defaultValue: "Couldn't load the list of users.",
          })}
        </EmptyState>
      ) : members === null ? (
        <LoadingStatus>
          {t("admin-users-loading", { defaultValue: "Loading users…" })}
        </LoadingStatus>
      ) : (
        <ul
          className="sb-admin-users"
          aria-label={t("admin-section-admins", {
            defaultValue: "Users",
          })}
        >
          {members.map((member) => {
            const isYou = member.userId === login.userId.value;
            const name = member.name || member.email || member.userId;
            return (
              <li key={member.userId} className="sb-admin-user">
                <span className="sb-admin-user-avatar" aria-hidden="true">
                  {name.charAt(0)}
                </span>
                <span className="sb-admin-user-text">
                  <span className="sb-admin-user-name" dir="auto">
                    {name}
                    {isYou && ` ${t("admin-you", { defaultValue: "(you)" })}`}
                  </span>
                  {member.name && member.email && (
                    <span className="sb-admin-user-email" dir="auto">
                      {member.email}
                    </span>
                  )}
                </span>
                <span className="sb-admin-user-role" data-role={member.role}>
                  {roleLabel(t, member.role)}
                </span>
                {canManage &&
                  (isYou ? (
                    <span
                      className="sb-admin-user-action-spacer"
                      aria-hidden="true"
                    />
                  ) : (
                    <IconButton
                      icon="person_remove"
                      label={t("admin-remove", {
                        name,
                        defaultValue: "Remove {{name}}",
                      })}
                      onClick={() => confirmRemove(member)}
                    />
                  ))}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
