import { useEffect, useState, type FormEvent } from 'react';
import { createIssue, getIssues, type Issue, type Item, type Site } from './api';
import ItemPicker from './ItemPicker';
import { canIssue, canIssueScheduleH, type Role } from './roles';

type Props = { token: string; role: Role | null; sites: Site[]; stockVersion: number; onLogout: () => void };

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}
const today = () => new Date().toISOString().slice(0, 10);

// Issue: give stock out at the counter. The system picks the batch (earliest expiry first).
// Schedule H: only a Pharmacist, with the prescription details. The server checks this too.
export default function IssuePage({ token, role, sites, stockVersion, onLogout }: Props) {
  const [siteId, setSiteId] = useState('');
  const [item, setItem] = useState<Item | null>(null);
  const [qty, setQty] = useState('');
  const [prescriberName, setPrescriberName] = useState('');
  const [prescriberRegNo, setPrescriberRegNo] = useState('');
  const [prescriptionDate, setPrescriptionDate] = useState('');
  const [patientName, setPatientName] = useState('');
  const [patientAddress, setPatientAddress] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false); // Schedule H entries without patient details
  const [list, setList] = useState<Issue[]>([]);
  const [onlyH, setOnlyH] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  function fail(err: Error) {
    if (err.message === 'LOGIN_EXPIRED') onLogout();
    else { setError(err.message); setMessage(''); }
  }

  useEffect(() => {
    getIssues(token, onlyH, from, to, onlyMissing).then(setList).catch(fail);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, stockVersion, reload, onlyH, from, to, onlyMissing]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!siteId || !item || !(Number(qty) > 0)) { setError('Choose a site, a medicine and a quantity'); return; }
    try {
      const done = await createIssue(token, siteId, item.id, Number(qty),
        item.scheduleH ? { prescriberName, prescriberRegNo, prescriptionDate, patientName, patientAddress } : undefined);
      setMessage(`Issued ${done.quantity} of ${done.itemName} from batch ${done.lines.map((l) => l.batchNumber).join(', ')}`);
      setError('');
      setItem(null); setQty(''); setPrescriberName(''); setPrescriberRegNo(''); setPrescriptionDate('');
      setPatientName(''); setPatientAddress('');
      setReload((n) => n + 1);
    } catch (err) { fail(err as Error); }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Issue</h2>
          <span className="muted">Give stock out at the counter. The earliest-expiry batch is picked for you; expired stock is never issued.</span>
        </div>
        {onlyH && <button className="btn btn-light" onClick={() => window.print()}>Print register</button>}
      </div>

      {!canIssue(role) && (
        <div className="card muted" style={{ marginBottom: 16 }}>Your role can see the issue register but cannot issue stock.</div>
      )}
      {canIssue(role) && (
      <form className="card form-grid" onSubmit={handleSubmit}>
        <label>Site
          <select className="select" value={siteId} onChange={(e) => setSiteId(e.target.value)}>
            <option value="">Choose site</option>
            {sites.map((s) => <option key={s.id} value={s.id}>{s.code} · {s.name}</option>)}
          </select>
        </label>
        <label className="wide">Medicine
          <ItemPicker token={token} value={item} onChange={setItem} />
        </label>
        <label>Quantity (units)
          <input className="input" type="number" min="1" value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        {item?.scheduleH && (
          <>
            <p className="wide muted small"><span className="badge-h">Sch H</span>{' '}
              {canIssueScheduleH(role)
                ? 'Pharmacist only. Enter the patient and prescription details.'
                : 'Only a Pharmacist can issue this medicine. Ask the pharmacist on duty.'}
            </p>
            <label>Patient name
              <input className="input" value={patientName} onChange={(e) => setPatientName(e.target.value)} />
            </label>
            <label className="wide">Patient address
              <input className="input" value={patientAddress} onChange={(e) => setPatientAddress(e.target.value)} />
            </label>
            <label>Prescriber name
              <input className="input" value={prescriberName} onChange={(e) => setPrescriberName(e.target.value)} />
            </label>
            <label>Registration no.
              <input className="input" value={prescriberRegNo} onChange={(e) => setPrescriberRegNo(e.target.value)} />
            </label>
            <label>Prescription date
              <input className="input" type="date" max={today()} value={prescriptionDate} onChange={(e) => setPrescriptionDate(e.target.value)} />
            </label>
          </>
        )}
        <button className="btn" type="submit" disabled={!!item?.scheduleH && !canIssueScheduleH(role)}>Issue stock</button>
      </form>
      )}

      {message && <div className="success">{message}</div>}
      {error && <div className="error">{error}</div>}

      <div className="card">
        <div className="form-grid">
          <label className="check"><input type="checkbox" checked={onlyH} onChange={(e) => setOnlyH(e.target.checked)} /> Schedule H register only</label>
          <label className="check"><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} /> Missing patient details (for review)</label>
          <label>From <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label>To <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>Date</th><th>Site</th><th>Medicine</th><th>Batch</th><th>Qty</th><th>Issued by</th><th>Patient</th><th>Prescriber</th><th>Reg. no.</th><th>Rx date</th></tr>
            </thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.id}>
                  <td>{formatDate(i.createdAt)}</td>
                  <td>{i.site}</td>
                  <td><strong>{i.itemName}</strong> {i.scheduleH && <span className="badge-h">Sch H</span>}</td>
                  <td className="code">{i.lines.map((l) => <div key={l.batchId}>{l.batchNumber} × {l.quantity}</div>)}</td>
                  <td>{i.quantity}</td>
                  <td>{i.issuedBy}</td>
                  <td>
                    {i.patientMissing
                      ? <span className="status rejected">Patient details missing</span>
                      : i.patientName ? <>{i.patientName}<div className="muted small">{i.patientAddress}</div></> : '-'}
                  </td>
                  <td>{i.prescriberName ?? '-'}</td>
                  <td>{i.prescriberRegNo ?? '-'}</td>
                  <td>{i.prescriptionDate ? formatDate(i.prescriptionDate) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.length === 0 && <p className="empty">No issues for this filter</p>}
        </div>
      </div>
    </>
  );
}
