import React, { useState } from 'react';
import { Check, Copy, Cpu, Terminal, X } from 'lucide-react';

interface McpInfoModalProps {
  amapProxyReady: boolean;
  onClose: () => void;
}

const MCP_TOOLS = [
  {
    name: 'search_zhejiang_counties',
    desc: '按旅居/职场/康养偏好、高铁至杭沪时间、监测噪声及三甲医院筛选浙江 90 区县。',
  },
  {
    name: 'search_rental_compounds',
    desc: '检索浙江 11 城 1,633 个小区租房候选（支持预算、上班地/西湖地标、地铁线与电梯筛选项）。',
  },
  {
    name: 'get_compound_spotlight_detail',
    desc: '读取小区聚光灯 1.8km~3.8km 生活圈明细、楼栋电梯画像、城市地标距离及高德实景缓存店铺。',
  },
  {
    name: 'plan_multimodal_commute',
    desc: '规划小区至工作地或西湖等地标的公交地铁、骑行与驾车耗时距离对比（自动 WGS-84↔GCJ-02 转换）。',
  },
];

const CONFIG_SNIPPET = JSON.stringify(
  {
    mcpServers: {
      'openlivability-zhejiang': {
        command: 'python3',
        args: ['/path/to/OpenLivability/server/mcp_server.py'],
      },
    },
  },
  null,
  2
);

export const McpInfoModal: React.FC<McpInfoModalProps> = ({ amapProxyReady, onClose }) => {
  const [copied, setCopied] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  const handleCopy = () => {
    void navigator.clipboard.writeText(CONFIG_SNIPPET);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleLivePing = async () => {
    setTesting(true);
    try {
      const res = await fetch('/api/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
      });
      const json = await res.json();
      const names = (json.result?.tools || []).map((t: any) => t.name);
      setTestResult(`✅ HTTP /api/mcp 连通成功，已注册 ${names.length} 个工具：${names.join(', ')}`);
    } catch (e) {
      setTestResult(`⚠️ MCP 探活失败：${String(e)}`);
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-3xl apple-glass p-6 shadow-2xl space-y-4 max-h-[88vh] overflow-y-auto apple-scroll">
        <div className="flex items-start justify-between gap-3 border-b border-black/5 pb-3">
          <div>
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-[#007AFF]/12 text-[#0062CC]">
              <Cpu className="w-3.5 h-3.5" />
              标准 JSON-RPC 2.0 MCP 服务（v3.0）
            </div>
            <h2 className="text-lg font-bold text-[#1D1D1F] mt-1">
              OpenLivability · 栖居浙里 MCP 工具网关
            </h2>
            <p className="text-xs text-[#6E6E73] mt-0.5">
              支持 Antigravity / Claude Desktop / Cursor 本地 stdio 直接挂载，或通过 HTTP POST <code className="px-1 py-0.5 bg-black/5 rounded">/api/mcp</code> 调用 · 高德安全代理状态：
              <strong className={amapProxyReady ? 'text-[#248A3D]' : 'text-[#D97706]'}>
                {amapProxyReady ? ' 已就绪' : ' 本地空间模式'}
              </strong>
            </p>
          </div>
          <button
            type="button"
            aria-label="关闭 MCP 面板"
            onClick={onClose}
            className="p-1.5 rounded-full hover:bg-black/5 text-[#6E6E73]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {MCP_TOOLS.map((t) => (
            <div key={t.name} className="bg-white/85 border border-black/5 rounded-2xl p-3 space-y-1">
              <div className="text-xs font-extrabold text-[#0062CC] font-mono">{t.name}</div>
              <p className="text-[11.5px] text-[#3A3A3C] leading-relaxed">{t.desc}</p>
            </div>
          ))}
        </div>

        <div className="bg-[#1D1D1F] text-[#F5F5F7] rounded-2xl p-3.5 space-y-2">
          <div className="flex items-center justify-between text-[11px] text-[#A1A1A6]">
            <span className="flex items-center gap-1.5 font-semibold">
              <Terminal className="w-3.5 h-3.5 text-[#34C759]" />
              本地客户端 `mcp_config` 配置片段（零明文密钥）
            </span>
            <button
              type="button"
              onClick={handleCopy}
              className="flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-[10.5px] font-bold"
            >
              {copied ? <Check className="w-3 h-3 text-[#34C759]" /> : <Copy className="w-3 h-3" />}
              {copied ? '已复制' : '复制配置'}
            </button>
          </div>
          <pre className="text-[11px] font-mono overflow-x-auto leading-relaxed text-[#E5E5EA]">{CONFIG_SNIPPET}</pre>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={handleLivePing}
            disabled={testing}
            className="px-4 py-2 rounded-xl bg-[#007AFF] text-white text-xs font-bold hover:bg-[#0066D6] disabled:opacity-50"
          >
            {testing ? '正在验证 /api/mcp…' : '在线自检 tools/list'}
          </button>
          {testResult && <span className="text-xs font-semibold text-[#1D1D1F]">{testResult}</span>}
        </div>
      </div>
    </div>
  );
};
