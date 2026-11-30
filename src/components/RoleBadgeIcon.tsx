import { useI18n } from "../i18n";

interface RoleBadgeIconProps {
  role: "owner" | "admin";
  className?: string;
}

/** Crisp, solid 14x14 role badge icons for Server Owner (gold crown) and Admin (ice-blue faceted shield). */
export function RoleBadgeIcon({
  role,
  className = "h-3.5 w-3.5 shrink-0",
}: RoleBadgeIconProps) {
  const { t } = useI18n();
  const label = t(
    role === "owner" ? "modals.serverSettings.roles.owner" : "modals.serverSettings.roles.admin"
  );

  if (role === "owner") {
    return (
      <span title={label} className="inline-flex shrink-0 items-center">
        <svg
          viewBox="0 0 16 16"
          width={14}
          height={14}
          role="img"
          aria-label={label}
          className={className}
        >
          <title>{label}</title>
          <path
            d="M2 4.5 L5.2 8.2 L8 2.4 L10.8 8.2 L14 4.5 L12.8 11.4 H3.2 Z"
            fill="#F5B942"
          />
          <path
            d="M8 2.4 L10.8 8.2 L8 11.4 L5.2 8.2 Z"
            fill="#FDE68A"
            fillOpacity={0.45}
          />
          <path d="M8 6.7 L9.1 8.2 L8 9.7 L6.9 8.2 Z" fill="#D9931E" />
          <rect x={3} y={12.2} width={10} height={1.6} rx={0.4} fill="#D9931E" />
        </svg>
      </span>
    );
  }

  return (
    <span title={label} className="inline-flex shrink-0 items-center">
      <svg
        viewBox="0 0 16 16"
        width={14}
        height={14}
        role="img"
        aria-label={label}
        className={className}
      >
        <title>{label}</title>
        <path
          d="M8 1.6 L13.6 3.7 V7.9 C13.6 11.2 11.2 13.5 8 14.6 C4.8 13.5 2.4 11.2 2.4 7.9 V3.7 Z"
          fill="#7DD3FC"
          stroke="#38BDF8"
          strokeWidth={0.9}
          strokeLinejoin="round"
        />
        <path
          d="M8 1.6 L13.6 3.7 V7.9 C13.6 11.2 11.2 13.5 8 14.6 Z"
          fill="#38BDF8"
          fillOpacity={0.6}
        />
        <path
          d="M8 2.6 L3.4 4.3 V7.8 C3.4 8.4 3.5 9 3.7 9.5 L8 5.4 Z"
          fill="#E0F2FE"
          fillOpacity={0.55}
        />
      </svg>
    </span>
  );
}
