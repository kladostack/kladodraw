export const KladodrawLogo = ({ withText }: { withText?: boolean }) => (
  <div
    style={{
      display: "flex",
      alignItems: "center",
      gap: "0.75rem",
      fontSize: "2.25rem",
    }}
  >
    <img src="/logo.svg" alt="" width={48} height={48} />
    {withText && "Kladodraw"}
  </div>
);
