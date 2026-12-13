const logo = new URL('../mailvault.svg', import.meta.url).href

/** Decorative alongside visible MailVault labels. */
export function Brand({ size = 40 }: { size?: number }): React.JSX.Element {
  return <img src={logo} width={size} height={size} alt="" draggable={false} />
}
