import { answerDiscard, useDiscardAsk } from '../lib/discard'
import ConfirmSheet from './ConfirmSheet'

/** 書きかけのまま閉じようとしたときの確認。App.tsx 直下に一度だけ置く */
export default function DiscardDialog() {
  if (!useDiscardAsk()) return null
  return (
    <ConfirmSheet
      title="書きかけの内容を捨てますか？"
      message="まだ保存していません。"
      confirmLabel="捨てて閉じる"
      cancelLabel="編集に戻る"
      danger
      onConfirm={() => answerDiscard(true)}
      onCancel={() => answerDiscard(false)}
    />
  )
}
