import { Toaster } from "sonner";

interface KordonToasterProps {
  bottomOffset?: number;
}

/** Global matte-dark notification toaster matching Kordon's surface palette. */
export function KordonToaster({ bottomOffset = 16 }: KordonToasterProps) {
  return (
    <Toaster
      position="bottom-right"
      theme="dark"
      offset={{ bottom: bottomOffset, right: 16 }}
      toastOptions={{
        style: {
          backgroundColor: "#141416",
          backgroundImage: "none",
          borderColor: "rgba(255, 255, 255, 0.08)",
          color: "#f4f4f6",
          boxShadow: "0 8px 24px rgba(0, 0, 0, 0.45)",
        },
        classNames: {
          toast:
            "!rounded-lg !border !border-white/[0.08] !bg-[#141416] !text-[#f4f4f6] !shadow-lg !shadow-black/50 !backdrop-blur-none",
          title: "!text-[13px] !font-medium !text-[#f4f4f6]",
          description: "!text-xs !text-[#a1a4af]",
          success: "!border-white/[0.08] !bg-[#141416] !text-[#f4f4f6]",
          error: "!border-kordon-red/40 !bg-[#141416] !text-[#f4f4f6]",
          icon: "!text-[#d6d9e2]",
        },
      }}
    />
  );
}
