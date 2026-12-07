#!/bin/bash
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
echo "🚀 启动《栖居浙里 · OpenLivability》空间选址服务..."
echo "   访问地址: http://127.0.0.1:8088"
echo "   (如需重新编译全量 WGS-84 数据，运行: python3 pipeline/build_livability_data.py)"
echo "   (如需重新打包前端，运行: cd webapp && npm run build)"
python3 "$DIR/server/app.py"
