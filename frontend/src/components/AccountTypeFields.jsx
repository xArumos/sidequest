// Regular user / Game Developer choice, used at registration and on a new Google
// account's first sign-in. Choosing developer requires ticking the certification box.
export const DEVELOPER_DISCLAIMER = 'Developer status is self-declared and is not independently verified by SideQuest.'

export default function AccountTypeFields({ developer, onChange }) {
  return <fieldset className="account-type-fields">
    <legend>Account type</legend>
    <label><input type="radio" name="accountType" value="regular" checked={!developer} onChange={() => onChange(false)} /> Regular User</label>
    <label><input type="radio" name="accountType" value="developer" checked={developer} onChange={() => onChange(true)} /> Game Developer</label>
    {developer && <>
      <p className="subtle-text">{DEVELOPER_DISCLAIMER}</p>
      <label><input type="checkbox" name="developerCertification" required /> I certify that I am a developer or authorized representative of the games I intend to claim.</label>
    </>}
  </fieldset>
}
