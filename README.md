# 建筑玻璃幕墙防鸟撞评估系统

浏览器端的建筑玻璃防鸟撞（bird-strike）评估工具。TypeScript + WebGPU，反射计算、射线求交、风险评分与立面渲染全部在 GPU 上完成，项目数据持久化在 IndexedDB。不支持 WebGPU 的浏览器自动回退到与 GPU 同构的 CPU 参考引擎。

## 运行

```bash
npm install
npm run dev        # 开发服务器
npm run build      # 类型检查 + 生产构建
npm test           # Node 单元测试(菲涅尔物理 / CPU 引擎 / 种子项目 / OBJ)
```

Chrome / Edge 113+ 支持 WebGPU。首次打开会自动生成两个示例项目：临湖办公楼、带玻璃连廊的商场。

## 七个页面

| 页面 | 功能 |
| --- | --- |
| 项目列表 | 新建 / 复制 / 导入导出 JSON / 删除，IndexedDB 自动保存 |
| 建筑与环境 | OBJ 体块导入（AABB 代理）、玻璃面分格与转角/连廊标记、树木水体简模摆放 |
| 玻璃库 | 法向反射率 R0、透射率、镀膜颜色、点阵/条纹防鸟图案与间距，R0 自动反推折射率 |
| 反射分析 | 按鸟飞行高度/方向/距离，GPU compute 逐面板算入射角、菲涅尔反射率、反射内容（天空/树/水/建筑）、可看穿 |
| 风险评估 | 反射强度+绿化距离+楼层+可看穿四因子加权评分，立面热力图与分级清单 |
| 措施方案 | 高风险面板一键替换防鸟玻璃，改造前后风险对比、改造面积与清单 |
| 设置 | 菲涅尔 GPU/公式精度校验、评分权重、GPU/CPU 交叉校验、HTML 评估报告导出 |

## 反射物理（硬指标）

玻璃反射按精确菲涅尔公式（介质界面 s/p 偏振平均）随入射角变化：

```
η = (1+√R0)/(1−√R0)                       // 由厂家法向反射率反推等效折射率
F(η,θ) = ½(Rs² + Rp²)                     // Rs、Rp 为 s/p 振幅反射系数
Reff(θ) = R0 + (1−R0)·(F(θ)−F0)/(1−F0)    // 法向=R0，掠射→1
```

同一份公式有 TS（`src/core/fresnel.ts`）与 WGSL（`src/webgpu/shaders/common.wgsl.ts`）两套逐行对应实现。无头 Chrome 实测 η=1.52、0°–89° 全角度 **GPU 与解析公式最大绝对误差 1.16×10⁻⁶（阈值 1%）**，89° 掠射反射率 0.9047、近 90° 趋近 1。

## GPU/CPU 同构

`src/cpu/analyzer.ts` 与 `src/webgpu/shaders/reflection.compute.wgsl.ts` 实现完全相同的计算（Möller–Trumbore 三角形求交、slab AABB、射线-球、菲涅尔、风险分）。实测两个种子项目 GPU 与 CPU：

- 有效反射率最大偏差 ~10⁻⁷，风险分最大偏差 ~10⁻⁵
- 反射内容分类、风险等级 0 不一致

## 目录结构

```
src/
  core/        领域模型、数学、菲涅尔、风险模型、OBJ 解析、存储、种子数据、报告
  cpu/         CPU 参考分析引擎(WebGPU 回退 + 交叉校验)
  webgpu/      GpuEngine(compute)、SceneRenderer(渲染)、相机、WGSL 着色器
  pages/       七个页面
  ui/          DOM 辅助与 3D 视口
tests/         Node 单元测试 + CDP 无头浏览器驱动
public/        WebGPU 自测页(菲涅尔校验 / 渲染验证 / 着色器检查)
```
