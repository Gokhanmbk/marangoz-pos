import { useState } from 'react';
import type { Ekstre, GelirTablosu, Hesap, KdvOzeti, Mizan } from '@marangoz/shared';
import { bugun, trTarih } from '../api';
import { Durum, TarihAraligi, Tutar, useVeri } from '../ortak';
import { EkstreTablosu } from './Cariler';

const SEKMELER: Array<[string, string]> = [
  ['mizan', 'Mizan'],
  ['ekstre', 'Hesap ekstresi'],
  ['gelir', 'Gelir tablosu'],
  ['kdv', 'KDV özeti'],
];

function useAralik(): [[string, string], (a: string, b: string) => void] {
  const [a, setA] = useState<[string, string]>([`${bugun().slice(0, 4)}-01-01`, bugun()]);
  return [a, (bas, bit) => setA([bas, bit])];
}

/** Tabloyu Excel'in açabileceği, Türkçe karakterleri koruyan CSV olarak indirir */
function csvIndir(ad: string, satirlar: Array<Array<string | number>>) {
  const metin = satirlar.map((s) => s.map((h) => `"${String(h).replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['﻿' + metin], { type: 'text/csv;charset=utf-8' }));
  a.download = ad;
  a.click();
  URL.revokeObjectURL(a.href);
}
const csvTutar = (k: number) => (k / 100).toFixed(2).replace('.', ',');

export function Raporlar({ sekme, kod }: { sekme: string; kod: string }) {
  return (
    <>
      <header className="baslik">
        <h1>Raporlar</h1>
        <button className="dugme" onClick={() => window.print()}>
          Yazdır
        </button>
      </header>
      <div className="sekmeler">
        {SEKMELER.map(([k, ad]) => (
          <a key={k} href={`#/raporlar?sekme=${k}`} className={sekme === k ? 'secili' : ''}>
            {ad}
          </a>
        ))}
      </div>
      {sekme === 'mizan' && <MizanRaporu />}
      {sekme === 'ekstre' && <HesapEkstresi kod={kod} />}
      {sekme === 'gelir' && <GelirRaporu />}
      {sekme === 'kdv' && <KdvRaporu />}
    </>
  );
}

function MizanRaporu() {
  const [[bas, bit], degis] = useAralik();
  const [yalnizAna, setYalnizAna] = useState(false);
  const { veri, hata, yukleniyor } = useVeri<Mizan>(`/raporlar/mizan?bas=${bas}&bit=${bit}`);
  const satirlar = (veri?.satirlar ?? []).filter((s) => !yalnizAna || s.seviye === 0);
  return (
    <>
      <div className="satir-araci">
        <TarihAraligi bas={bas} bit={bit} degis={degis} />
        <label className="onay-kutusu">
          <input type="checkbox" checked={yalnizAna} onChange={(e) => setYalnizAna(e.target.checked)} /> Yalnızca ana hesaplar
        </label>
        {veri && (
          <button
            className="dugme"
            onClick={() =>
              csvIndir(`mizan_${bas}_${bit}.csv`, [
                ['Hesap kodu', 'Hesap adı', 'Borç', 'Alacak', 'Borç bakiye', 'Alacak bakiye'],
                ...veri.satirlar.map((s) => [s.kod, s.ad, csvTutar(s.borc), csvTutar(s.alacak), csvTutar(s.borc_bakiye), csvTutar(s.alacak_bakiye)]),
              ])
            }
          >
            Excel'e aktar
          </button>
        )}
      </div>
      <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
        {veri && (
          <table className="tablo">
            <thead>
              <tr>
                <th className="dar">Kod</th>
                <th>Hesap</th>
                <th className="sag">Borç</th>
                <th className="sag">Alacak</th>
                <th className="sag">Borç bakiye</th>
                <th className="sag">Alacak bakiye</th>
              </tr>
            </thead>
            <tbody>
              {satirlar.map((s) => (
                <tr key={s.kod} className={s.seviye ? 'alt-hesap' : 'ana-hesap'}>
                  <td>
                    <a href={`#/raporlar?sekme=ekstre&kod=${s.kod}`}>{s.kod}</a>
                  </td>
                  <td>{s.ad}</td>
                  <td className="sag">
                    <Tutar k={s.borc} />
                  </td>
                  <td className="sag">
                    <Tutar k={s.alacak} />
                  </td>
                  <td className="sag">
                    <Tutar k={s.borc_bakiye} />
                  </td>
                  <td className="sag">
                    <Tutar k={s.alacak_bakiye} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={2}>Toplam {veri.toplam.borc === veri.toplam.alacak ? '(denk)' : '(DENK DEĞİL)'}</td>
                <td className="sag">
                  <Tutar k={veri.toplam.borc} bos="0,00 ₺" />
                </td>
                <td className="sag">
                  <Tutar k={veri.toplam.alacak} bos="0,00 ₺" />
                </td>
                <td className="sag">
                  <Tutar k={veri.toplam.borc_bakiye} bos="0,00 ₺" />
                </td>
                <td className="sag">
                  <Tutar k={veri.toplam.alacak_bakiye} bos="0,00 ₺" />
                </td>
              </tr>
            </tfoot>
          </table>
        )}
      </Durum>
    </>
  );
}

function HesapEkstresi({ kod: ilkKod }: { kod: string }) {
  const [[bas, bit], degis] = useAralik();
  const [kod, setKod] = useState(ilkKod);
  const hesaplar = useVeri<Hesap[]>('/hesaplar');
  const { veri, hata, yukleniyor } = useVeri<Ekstre>(kod ? `/raporlar/ekstre?kod=${encodeURIComponent(kod)}&bas=${bas}&bit=${bit}` : null);
  return (
    <>
      <div className="satir-araci">
        <label>
          Hesap
          <select value={kod} onChange={(e) => setKod(e.target.value)}>
            <option value="">Hesap seçin</option>
            {(hesaplar.veri ?? []).map((h) => (
              <option key={h.kod} value={h.kod}>
                {h.kod} {h.ad}
              </option>
            ))}
          </select>
        </label>
        <TarihAraligi bas={bas} bit={bit} degis={degis} />
      </div>
      {kod && (
        <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
          {veri && (
            <>
              <h2 className="ara-baslik">{veri.baslik}</h2>
              <EkstreTablosu e={veri} />
            </>
          )}
        </Durum>
      )}
    </>
  );
}

function GelirRaporu() {
  const [[bas, bit], degis] = useAralik();
  const { veri, hata, yukleniyor } = useVeri<GelirTablosu>(`/raporlar/gelir-tablosu?bas=${bas}&bit=${bit}`);
  const liste = (baslik: string, x: GelirTablosu['gelirler'], toplam: number) => (
    <>
      <tr className="ana-hesap">
        <td colSpan={2}>{baslik}</td>
        <td className="sag">
          <Tutar k={toplam} bos="0,00 ₺" />
        </td>
      </tr>
      {x.map((s) => (
        <tr key={s.kod} className="alt-hesap">
          <td>{s.kod}</td>
          <td>{s.ad}</td>
          <td className="sag">
            <Tutar k={s.tutar} />
          </td>
        </tr>
      ))}
    </>
  );
  return (
    <>
      <TarihAraligi bas={bas} bit={bit} degis={degis} />
      <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
        {veri && (
          <>
            <table className="tablo dar-tablo">
              <tbody>
                {liste('Gelirler', veri.gelirler, veri.gelir_toplami)}
                {liste('Giderler', veri.giderler, veri.gider_toplami)}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={2}>{veri.sonuc >= 0 ? 'Dönem kârı (yaklaşık)' : 'Dönem zararı (yaklaşık)'}</td>
                  <td className="sag">
                    <Tutar k={Math.abs(veri.sonuc)} bos="0,00 ₺" />
                  </td>
                </tr>
              </tfoot>
            </table>
            <p className="soluk kucuk-yazi">
              {trTarih(bas)} – {trTarih(bit)}. Yönetim amaçlı özet: stok sayımı, amortisman ve dönem sonu kayıtları girilmeden kesin kâr değildir.
              Resmi gelir tablosunu mali müşaviriniz hazırlar.
            </p>
          </>
        )}
      </Durum>
    </>
  );
}

function KdvRaporu() {
  const [donem, setDonem] = useState(bugun().slice(0, 7));
  const { veri, hata, yukleniyor } = useVeri<KdvOzeti>(`/raporlar/kdv?donem=${donem}`);
  const tablo = (baslik: string, x: KdvOzeti['hesaplanan'], toplam: number) => (
    <table className="tablo dar-tablo">
      <thead>
        <tr>
          <th>{baslik}</th>
          <th className="sag">Matrah</th>
          <th className="sag">KDV</th>
        </tr>
      </thead>
      <tbody>
        {x.length === 0 && (
          <tr>
            <td colSpan={3} className="soluk">
              Kayıt yok
            </td>
          </tr>
        )}
        {x.map((s) => (
          <tr key={s.oran}>
            <td>%{s.oran}</td>
            <td className="sag">
              <Tutar k={s.matrah} bos="0,00 ₺" />
            </td>
            <td className="sag">
              <Tutar k={s.kdv} bos="0,00 ₺" />
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={2}>Toplam</td>
          <td className="sag">
            <Tutar k={toplam} bos="0,00 ₺" />
          </td>
        </tr>
      </tfoot>
    </table>
  );
  return (
    <>
      <label className="dar-alan">
        Dönem
        <input type="month" value={donem} onChange={(e) => setDonem(e.target.value)} />
      </label>
      <Durum hata={hata} yukleniyor={yukleniyor && !veri}>
        {veri && (
          <>
            {tablo('Hesaplanan KDV (satışlar, 391)', veri.hesaplanan, veri.hesaplanan_toplam)}
            {tablo('İndirilecek KDV (alışlar, 191)', veri.indirilecek, veri.indirilecek_toplam)}
            <div className={`kutu ${veri.fark > 0 ? 'dikkat' : 'bilgi'}`}>
              <strong>{veri.fark >= 0 ? 'Ödenecek KDV (tahmini)' : 'Sonraki aya devreden KDV (tahmini)'}</strong>
              <p>
                <Tutar k={Math.abs(veri.fark)} bos="0,00 ₺" />
              </p>
            </div>
            <p className="soluk kucuk-yazi">
              Önceki aydan devreden KDV, tevkifat ve iadeler bu özete dahil değildir. Beyannameyi mali müşaviriniz verir; bu döküm hazırlık içindir.
            </p>
          </>
        )}
      </Durum>
    </>
  );
}
