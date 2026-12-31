export const Paragraph = (props: {
  children: React.ReactNode;
  style?: React.CSSProperties;
}) => {
  return (
    <p className="kladodraw__paragraph" style={props.style}>
      {props.children}
    </p>
  );
};
