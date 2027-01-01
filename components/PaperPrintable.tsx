import { printedQuestionNumber } from "../lib/shared-material";
import { materialDisplay, paperFigureCaption, passageChunks, sectionQuestionAssets } from "../lib/material-groups";
import { planPaperFigures, type PaperFigure } from "../lib/paper-figures";
import { selectedParts } from "../lib/question-parts";
import { paperSectionTitle } from "../lib/subject-papers";
import Image from "next/image";
import type { CSSProperties, ReactNode } from "react";
import type { QuestionWithSource } from "../lib/types";
import { defaultAssetLayout, questionStemHasAnswerBlank, scoreForQuestion, type PaperSettings } from "../lib/paper-templates";
import { AnalysisWithImages } from "./AnalysisWithImages";
import { MathText } from "./MathText";
import { PaperPages, type PaperBlock } from "./PaperPages";

const chineseDigits = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

function chineseNumber(value: number) {
  if (value < 10) return chineseDigits[value];
  if (value < 20) return `十${value % 10 ? chineseDigits[value % 10] : ""}`;
  if (value < 100) return `${chineseDigits[Math.floor(value / 10)]}十${value % 10 ? chineseDigits[value % 10] : ""}`;
  return String(value);
}

function formatQuestionNumber(value: number, format: PaperSettings["style"]["questionNumberStyle"]) {
  if (format === "parenthesized") return `（${value}）`;
  if (format === "chinese") return `${chineseNumber(value)}、`;
  return `${value}.`;
}

export function PaperPrintable({ title, subtitle, questions, settings, includeAnswers, preserveQuestionNumbers = false }: {
  title: string;
  subtitle: string;
  questions: QuestionWithSource[];
  settings: PaperSettings;
  includeAnswers?: boolean;
  preserveQuestionNumbers?: boolean;
}) {
  const questionMap = new Map(questions.map((question) => [question.id, selectedParts(question, settings.partSelections?.[question.id]).question]));
  const style = settings.style;
  const pageDimensions = style.pageSize === "A3" ? [297, 420] : [210, 297];
  const [pageWidth, pageHeight] = style.orientation === "landscape" ? [...pageDimensions].reverse() : pageDimensions;
  const paperVariables = {
    "--paper-width": `${pageWidth}mm`,
    "--paper-height": `${pageHeight}mm`,
    "--paper-margin-top": `${style.marginTop}mm`,
    "--paper-margin-right": `${style.marginRight}mm`,
    "--paper-margin-bottom": `${style.marginBottom}mm`,
    "--paper-margin-left": `${style.marginLeft}mm`,
    "--paper-body-font": style.bodyFont,
    "--paper-body-size": `${style.bodySize}pt`,
    "--paper-line-height": style.lineHeight,
    "--paper-letter-spacing": `${style.letterSpacing}em`,
    "--paper-title-font": style.titleFont,
    "--paper-title-size": `${style.titleSize}pt`,
    "--paper-title-weight": style.titleWeight,
    "--paper-title-spacing": `${style.titleLetterSpacing}em`,
    "--paper-title-line-height": style.titleLineHeight,
    "--paper-title-gap": `${style.titleMarginBottom}mm`,
    "--paper-subtitle-size": `${style.subtitleSize}pt`,
    "--paper-subtitle-weight": style.subtitleWeight,
    "--paper-subtitle-spacing": `${style.subtitleLetterSpacing}em`,
    "--paper-section-title-size": `${style.sectionTitleSize}pt`,
    "--paper-section-title-weight": style.sectionTitleWeight,
    "--paper-section-heading-gap": `${style.sectionHeadingGap}mm`,
    "--paper-section-heading-padding": `${style.sectionHeadingPadding}mm`,
    "--paper-header-bottom-spacing": `${style.headerBottomSpacing}mm`,
    "--paper-candidate-size": `${style.candidateInfoSize}pt`,
    "--paper-candidate-gap": `${style.candidateInfoGap}mm`,
    "--paper-notice-margin-top": `${style.noticeMarginTop}mm`,
    "--paper-notice-margin-bottom": `${style.noticeMarginBottom}mm`,
    "--paper-question-gap": `${style.questionGap}mm`,
    "--paper-section-gap": `${style.sectionGap}mm`,
    "--paper-question-number-size": `${style.questionNumberSize}pt`,
    "--paper-question-indent": `${style.questionIndent}mm`,
    "--paper-option-columns": style.optionColumns,
    "--paper-column-count": style.columns,
  } as CSSProperties;
  const header = <>
      <header className="paper-document-header">
        {style.headerStyle === "exam" && style.headerLabel && <div className="paper-exam-label">{style.headerLabel}</div>}
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
        {style.headerStyle !== "none" && <div className="paper-candidate-info">{settings.infoFields.map((field) => <span key={field}>{field}：____________</span>)}</div>}
      </header>
      {settings.notice.trim() && style.noticeStyle !== "hidden" && <section className="paper-notice"><strong>注意事项</strong>{settings.notice.split("\n").map((line, index) => <p key={`${index}-${line}`}>{line}</p>)}</section>}
      {!questions.length && <section className="empty-state"><h2>空白试卷</h2><p>这份试卷还没有题目。</p></section>}
  </>;
  let globalIndex = 0;
  let visibleSectionIndex = 0;
  const blocks: PaperBlock[] = settings.sections.flatMap((section) => {
        const sectionQuestions = section.questionIds.map((id) => questionMap.get(id)).filter(Boolean) as QuestionWithSource[];
        if (!sectionQuestions.length) return [];
        const assets = sectionQuestionAssets(sectionQuestions, settings.assetLayouts, asset => Boolean(asset.url));
        const title = preserveQuestionNumbers ? section.title : paperSectionTitle(section, settings, visibleSectionIndex++);
        const heading = <div className="paper-section-heading"><h2>{title}</h2><span>{section.scoreDetail}</span></div>;
        return sectionQuestions.flatMap((question, sectionIndex): PaperBlock[] => {
              const { passage, child } = materialDisplay(question, sectionQuestions[sectionIndex - 1]);
              const questionNumber = ++globalIndex;
              const number = preserveQuestionNumbers ? printedQuestionNumber(question.sourceLabel) ?? question.number : String(questionNumber);
              const score = scoreForQuestion(section, sectionIndex);
              const figures = planPaperFigures(question, assets[sectionIndex], number, settings, asset => !!asset.url);
              const renderAsset = (asset: QuestionWithSource["assets"][number], answerAsset = false, figure?: PaperFigure) => {
                if (!asset.url) return null;
                const layout = settings.assetLayouts[asset.id] ?? defaultAssetLayout(questionNumber);
                const caption = figure?.caption ?? paperFigureCaption(answerAsset ? asset.label : layout.caption, number, answerAsset);
                return (
                  <figure className={figure?.compact ? "paper-asset-stage paper-compact-figure" : "paper-asset-stage"} key={asset.id}>
                    <div style={{ transform: `translate(${layout.x}px, ${layout.y}px) scale(${layout.scale / 100})` }}>
                      <Image src={asset.url} width={asset.width ?? 420} height={asset.height ?? 280} alt={caption} unoptimized loading="eager" />
                      <figcaption>{caption}</figcaption>
                    </div>
                  </figure>
                );
              };
              const renderRow = (row: PaperFigure[]) => row[0].compact
                ? <div className="paper-figure-row" key={row[0].asset.id}>{row.map(item => renderAsset(item.asset, false, item))}</div>
                : renderAsset(row[0].asset, false, row[0]);
              const rows: ReactNode[] = figures.before.map(renderRow);
              if (figures.optionRows.length) {
                figures.optionRows.forEach((row, i) => rows.push(
                  <div className="paper-picture-options" key={"options-" + i}>
                    {row.map(({ key, content, picture }, index) => <div key={index} data-option-key={key}>
                      <b>{key}.</b><div>
                        {content && <MathText text={content} />}
                        {picture?.asset.url && <Image src={picture.asset.url} width={picture.asset.width ?? 420}
                          height={picture.asset.height ?? 280} alt={picture.caption} unoptimized loading="eager" />}
                      </div>
                    </div>)}
                  </div>,
                ));
              } else if (question.options?.length) {
                rows.push(<div className="paper-options" key="options">{question.options.map((option) => <span key={option.key}><b>{option.key}.</b> <MathText text={option.content} /></span>)}</div>);
              }
              rows.push(...figures.after.map(renderRow));
              if (includeAnswers) rows.push(<div key="answer" className="paper-answer printable-answer"><strong>答案：</strong><MathText text={question.answer || "未录入"} /><br /><strong>解析：</strong><AnalysisWithImages text={question.analysis || "未录入"} assets={question.assets} renderAsset={(asset) => renderAsset(asset, true)} /></div>);
              const configuredBlank = settings.answerSpaces[question.id];
              // The paginator measures whole blocks. Give it complete rows to move
              // when a narrow column or a long stem leaves too little room for all.
              const automatic = figures.optionRows.length || figures.before.some(row => row[0].compact);
              const usableHeight = (pageHeight - style.marginTop - style.marginBottom - style.sectionHeadingGap
                - style.sectionHeadingPadding - style.questionGap) * 96 / 25.4 - 40 - style.sectionTitleSize * style.lineHeight * 4 / 3;
              const font = style.bodySize * 4 / 3;
              const textHeight = (text: string, width = figures.width - 60) => {
                const chars = Math.max(3, Math.floor(width / (font * (1 + Math.max(0, style.letterSpacing)))));
                return text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / chars)), 0) * font * style.lineHeight;
              };
              const chunks = passageChunks(passage);
              const stems = automatic && textHeight(child) > usableHeight * .65 ? passageChunks(child) : [child];
              const last = !automatic || (stems.length === 1 && textHeight(child) + textHeight(chunks.at(-1) ?? "") < usableHeight / 2)
                ? chunks.pop() : undefined;
              const materialBlocks = chunks.map((chunk, i) => ({
                id: question.id + "-material-" + i, number, sectionId: section.id, heading, answer: false, minimumBlank: 0,
                content: <div className="paper-material"><MathText text={chunk} /></div>,
              }));
              const groups: ReactNode[][] = stems.map((stem, index) => {
                const end = index === stems.length - 1;
                return [<div className="paper-question-line" key="stem">
                  {index ? <span /> : <b>{preserveQuestionNumbers ? number + "." : formatQuestionNumber(questionNumber, style.questionNumberStyle)}</b>}
                  <div className="paper-question-stem"><MathText text={stem} />
                    {end && question.type === "fill" && !questionStemHasAnswerBlank(child) && <span className="paper-fill-blank" aria-label="答题空格" />}
                    {end && score > 0 && style.scoreStyle === "inline" && <span className="paper-question-score inline">（{score} 分）</span>}
                  </div>
                  {!index && score > 0 && style.scoreStyle === "right" && <span className="paper-question-score">（{score} 分）</span>}
                </div>];
              });
              let room = usableHeight - textHeight(stems.at(-1)!) - (last ? textHeight(last) : 0) - 16;
              rows.forEach((row, i) => {
                const options = figures.optionRows[i - figures.before.length];
                const height = options ? 170 + Math.max(...options.map(o => textHeight(o.content, figures.width / options.length - 40)))
                  : includeAnswers && i === rows.length - 1 ? 60 + textHeight(question.analysis || "") + 220 * question.assets.filter(a => a.role === "answer").length
                  : 215;
                if (automatic && room < height) { groups.push([]); room = usableHeight; }
                groups[groups.length - 1].push(row);
                room -= height;
              });
              const writing = question.type === "answer" && !includeAnswers;
              return [...materialBlocks, ...groups.map((group, i) => ({
                id: i ? question.id + "-figures-" + i : question.id, number, sectionId: section.id,
                answer: writing && i === groups.length - 1,
                minimumBlank: i === groups.length - 1 && Number.isFinite(configuredBlank) ? Math.max(0, configuredBlank) : 0,
                heading: i ? <div className="paper-figure-continuation">第 {number} 题（续）</div> : heading,
                content: <>{!i && last && <div className="paper-material"><MathText text={last} /></div>}{group}</>,
              }))];
        });
  });
  const className = `${settings.compact ? "compact" : "formal"} header-${style.headerStyle} divider-${style.headerDivider} section-divider-${style.sectionDivider} info-${style.infoStyle} notice-${style.noticeStyle} score-${style.scoreStyle} title-${style.titleAlign}${style.titleItalic ? " title-italic" : ""}${style.titleUnderline ? " title-underline" : ""}${style.showBindingLine ? " has-binding-line" : ""}`;
  return <>
    <style>{`@page { size: ${pageWidth}mm ${pageHeight}mm; margin: 0; }`}</style>
    <PaperPages className={className} variables={paperVariables} header={header} blocks={blocks}
      binding={style.showBindingLine && <aside className="paper-binding-line"><span>{style.bindingText}</span></aside>}
      footerText={style.footerText} showPageNumber={style.showPageNumber} columns={style.columns} />
  </>;
}
