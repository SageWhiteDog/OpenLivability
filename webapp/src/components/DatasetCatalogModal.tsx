import React, { useMemo, useState } from 'react';
import { CheckCircle2, Database, Layers, X } from 'lucide-react';
import { DatasetCatalogItem } from '../types';

interface DatasetCatalogModalProps {
  catalog: DatasetCatalogItem[];
  onClose: () => void;
}

export const DatasetCatalogModal: React.FC<DatasetCatalogModalProps> = ({ catalog, onClose }) => {
  const [activeCat, setActiveCat] = useState<string>('全部');

  const categories = useMemo(() => {
    const cats = Array.from(new Set(catalog.map((d) => d.category)));
    return ['全部', ...cats];
  }, [catalog]);

  const filtered = useMemo(
    () => (activeCat === '全部' ? catalog : catalog.filter((d) => d.category === activeCat)),
    [catalog, activeCat]
  );

  const totalFiles = useMemo(() => catalog.reduce((s, d) => s + (d.fileCount || 1), 0), [catalog]);
  const totalRows = useMemo(() => catalog.reduce((s, d) => s + (d.records || 0), 0), [catalog]);

  return (
    <div className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-4xl max-h-[86vh] rounded-3xl apple-glass flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-black/5 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <span className="w-9 h-9 rounded-2xl bg-[#007AFF]/12 text-[#007AFF] flex items-center justify-center">
              <Database className="w-4.5 h-4.5" />
            </span>
            <div>
              <h2 className="text-[17px] font-bold text-[#1D1D1F]">
                40 套浙江省政务开放数据集 · 全量融合激活清单
              </h2>
              <p className="text-xs text-[#6E6E73] mt-0.5">
                共 {catalog.length} 套逻辑数据集（{totalFiles} 个本地文件 · 累计约{' '}
                {(totalRows / 10000).toFixed(1)} 万条原始记录）+ OpenFreeMap WGS-84 实时矢量底座
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-black/5 text-[#6E6E73]"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Category filter chips */}
        <div className="px-6 py-3 border-b border-black/5 bg-white/45 flex flex-wrap gap-1.5 shrink-0">
          {categories.map((cat) => {
            const on = activeCat === cat;
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCat(cat)}
                className={`px-3 py-1 rounded-full text-xs font-bold transition-all border ${
                  on
                    ? 'bg-[#007AFF] text-white border-[#007AFF] shadow-sm'
                    : 'bg-white/80 text-[#3A3A3C] border-black/5 hover:bg-white'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        {/* Dataset Cards Grid */}
        <div className="flex-1 overflow-y-auto apple-scroll px-6 py-4 grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {filtered.map((item) => (
            <div
              key={item.name}
              className="p-3.5 rounded-2xl bg-white/85 border border-black/5 flex flex-col justify-between gap-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-[13px] text-[#1D1D1F] truncate">{item.name}</div>
                  <div className="flex flex-wrap items-center gap-1.5 mt-1">
                    <span className="px-2 py-0.5 rounded-full bg-[#F2F2F7] text-[#3A3A3C] text-[10.5px] font-semibold">
                      {item.category}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#007AFF]/10 text-[#0062CC] text-[10.5px] font-semibold">
                      <Layers className="w-2.5 h-2.5" />
                      {item.layer}
                    </span>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#34C759]/15 text-[#1E7E34] text-[10.5px] font-bold shrink-0">
                  <CheckCircle2 className="w-3 h-3" />
                  {item.status}
                </span>
              </div>

              <p className="text-[11.5px] text-[#515154] leading-snug">{item.usage}</p>

              <div className="flex items-center justify-between text-[10.5px] text-[#6E6E73] pt-1 border-t border-black/5">
                <span>本地文件：{item.fileCount} 份</span>
                <span className="tabular-nums font-semibold">
                  {item.records >= 10000
                    ? `约 ${(item.records / 10000).toFixed(1)} 万条`
                    : `${item.records.toLocaleString()} 条`}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
