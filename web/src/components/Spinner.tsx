interface Props {
  text: string;
  fullScreen?: boolean;
}

export function Spinner({ text, fullScreen = false }: Props) {
  return (
    <div className={fullScreen ? 'screen' : 'spinner-row'} role="status">
      <span className="spinner" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}
