/** Büyük, dokunmaya uygun rakam tuş takımı */
export function Tuslar(p: { deger: string; degistir: (d: string) => void; virgul?: boolean; azami?: number }) {
  const bas = (t: string) => {
    if (t === '⌫') return p.degistir(p.deger.slice(0, -1));
    if (t === 'C') return p.degistir('');
    if (t === ',') {
      if (p.deger.includes(',')) return;
      return p.degistir((p.deger || '0') + ',');
    }
    if (p.deger.includes(',') && p.deger.split(',')[1].length >= 2) return;
    if (p.azami && p.deger.length >= p.azami) return;
    p.degistir(p.deger === '0' ? t : p.deger + t);
  };
  const tuslar = ['1', '2', '3', '4', '5', '6', '7', '8', '9', p.virgul ? ',' : 'C', '0', '⌫'];
  return (
    <div className="tuslar">
      {tuslar.map((t) => (
        <button key={t} type="button" className="tus" onClick={() => bas(t)}>
          {t}
        </button>
      ))}
    </div>
  );
}
