// 字号上下文：NewsBriefing 按 props.typography 算好一份字号，组件用 useType() / useChartFont() 取，
// 不在各组件里直接读 theme.ts 的 TYPE，这样工作台「字体大小」里的调整能作用到整片。
import React, { createContext, useContext } from "react";
import { TYPE, TypeSettings, chartFont } from "./theme";

const TypeContext = createContext<TypeSettings>(TYPE);

export const TypeProvider: React.FC<{ value: TypeSettings; children: React.ReactNode }> = ({ value, children }) => (
  <TypeContext.Provider value={value}>{children}</TypeContext.Provider>
);

export const useType = () => useContext(TypeContext);

// 图表里的字号：传入按 100% 设计的像素，返回按「图表文字」百分比放大后的像素
export const useChartFont = () => {
  const type = useContext(TypeContext);
  return (px: number) => chartFont(type, px);
};
