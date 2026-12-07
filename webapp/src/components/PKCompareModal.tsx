import React from 'react';
import { Scale, X } from 'lucide-react';
import { PKEntry } from '../types';

interface PKCompareModalProps {
  items: PKEntry[];
  onRemove: (id: string) => void;
  onClose: () => void;
}

export const PKCompareModal: React.FC<PKCompareModalProps> = ({ items, onRemove, onClose }) => {
  if (items.length < 2) return null;
  const [a, b] = items;

  const rows: { label: string; va: string; vb: string }[] = [];
  if (a.kind === 'compound' && b.kind === 'compound' && a.compound && b.compound) {
    const ca = a.compound;
    const cb = b.compound;
    rows.push(
      { label: '整租一居参考', va: `¥${ca.estRent.toLocaleString()}/月`, vb: `¥${cb.estRent.toLocaleString()}/月` },
      { label: '合租单间参考', va: `¥${ca.rentShared.toLocaleString()}/月`, vb: `¥${cb.rentShared.toLocaleString()}/月` },
      { label: '1.8km餐饮烟火', va: `${ca.diningCount18} 处`, vb: `${cb.diningCount18} 处` },
      { label: '最近大型商场', va: `${ca.nearestMallName} (${ca.nearestMallKm}km)`, vb: `${cb.nearestMallName} (${cb.nearestMallKm}km)` },
      { label: '最近轨交/枢纽', va: `${ca.metroName} (${ca.metroKm}km)`, vb: `${cb.metroName} (${cb.metroKm}km)` },
      { label: '最近重点医院', va: `${ca.hospKm} km`, vb: `${cb.hospKm} km` },
      { label: '监测环境噪声', va: `${ca.noiseDb} dB`, vb: `${cb.noiseDb} dB` },
      { label: '二手参考均价', va: `${(ca.priceSqm / 10000).toFixed(2)} 万/㎡`, vb: `${(cb.priceSqm / 10000).toFixed(2)} 万/㎡` }
    );
  } else if (a.county && b.county) {
    const ca = a.county;
    const cb = b.county;
    rows.push(
      { label: '高铁至杭州东', va: `${ca.hsr.toHangzhouMin} 分钟`, vb: `${cb.hsr.toHangzhouMin} 分钟` },
      { label: '高铁至上海虹桥', va: `${ca.hsr.toShanghaiMin} 分钟`, vb: `${cb.hsr.toShanghaiMin} 分钟` },
      { label: '环境监测噪声', va: `${ca.metrics.noiseDb} dB`, vb: `${cb.metrics.noiseDb} dB` },
      { label: '地表水质等级', va: ca.metrics.waterLabel, vb: cb.metrics.waterLabel },
      { label: '森林公园数量', va: `${ca.metrics.forestParks} 处`, vb: `${cb.metrics.forestParks} 处` },
      { label: '三级医院数量', va: `${ca.metrics.grade3Hospitals} 家`, vb: `${cb.metrics.grade3Hospitals} 家` },
      { label: '城镇收入结余率', va: `${ca.metrics.savingsRate}%`, vb: `${cb.metrics.savingsRate}%` },
      { label: '月均生活参考', va: `¥${ca.metrics.estMonthlyLivingCost.toLocaleString()}`, vb: `¥${cb.metrics.estMonthlyLivingCost.toLocaleString()}` }
    );
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/25 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-xl rounded-3xl apple-glass p-5 shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-black/5">
          <div className="flex items-center gap-2 font-bold text-base text-[#1D1D1F]">
            <Scale className="w-4 h-4 text-[#007AFF]" />
            <span>客观空间横向对比</span>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full hover:bg-black/5 text-[#6E6E73]">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2 py-3 border-b border-black/5 text-xs font-bold">
          <div className="text-[#6E6E73]">对比维度</div>
          <div className="flex items-center justify-between text-[#1D1D1F] bg-[#007AFF]/8 px-2.5 py-1.5 rounded-xl">
            <span className="truncate">{a.title}</span>
            <button type="button" onClick={() => onRemove(a.id)} className="ml-1 text-[#6E6E73]">
              ×
            </button>
          </div>
          <div className="flex items-center justify-between text-[#1D1D1F] bg-[#34C759]/12 px-2.5 py-1.5 rounded-xl">
            <span className="truncate">{b.title}</span>
            <button type="button" onClick={() => onRemove(b.id)} className="ml-1 text-[#6E6E73]">
              ×
            </button>
          </div>
        </div>

        <div className="divide-y divide-black/5 text-xs">
          {rows.map((r) => (
            <div key={r.label} className="grid grid-cols-3 gap-2 py-2.5 items-center">
              <div className="font-semibold text-[#6E6E73]">{r.label}</div>
              <div className="font-bold text-[#1D1D1F] px-2 tabular-nums">{r.va}</div>
              <div className="font-bold text-[#1D1D1F] px-2 tabular-nums">{r.vb}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
