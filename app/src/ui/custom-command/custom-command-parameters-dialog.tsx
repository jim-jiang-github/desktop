import * as React from 'react'
import {
  CustomCommandScope,
  ICustomCommand,
  ICustomCommandParameter,
} from '../../lib/custom-command'
import { Repository } from '../../models/repository'
import { Dispatcher } from '../dispatcher'
import { Dialog, DialogContent, DialogFooter } from '../dialog'
import { OkCancelButtonGroup } from '../dialog/ok-cancel-button-group'
import { TextBox } from '../lib/text-box'

interface ICustomCommandParametersDialogProps {
  readonly command: ICustomCommand
  readonly repository: Repository
  readonly scope: CustomCommandScope
  readonly dispatcher: Pick<Dispatcher, 'runCustomCommand'>
  readonly parameters: ReadonlyArray<ICustomCommandParameter>
  readonly onDismissed: () => void
}

/** Collect the values to use for a single execution. */
export function CustomCommandParametersDialog(
  props: ICustomCommandParametersDialogProps
) {
  const [values, setValues] = React.useState(props.parameters)
  const onChanged = React.useCallback((index: number, value: string) => {
    setValues(current =>
      current.map((p, i) => (i === index ? { ...p, value } : p))
    )
  }, [])
  const onSubmit = React.useCallback(() => {
    props.onDismissed()
    void props.dispatcher.runCustomCommand(
      props.repository,
      props.command.id,
      props.scope,
      values
    )
  }, [props, values])
  return (
    <Dialog
      id="custom-command-parameters"
      title={`Run ${props.command.name}`}
      onSubmit={onSubmit}
      onDismissed={props.onDismissed}
    >
      <DialogContent>
        <p>
          Values are available as PowerShell variables. Successful runs save
          these values locally; do not enter secrets.
        </p>
        {values.map((parameter, index) => (
          <ParameterInput
            key={parameter.name}
            index={index}
            parameter={parameter}
            onChanged={onChanged}
          />
        ))}
      </DialogContent>
      <DialogFooter>
        <OkCancelButtonGroup okButtonText="Run" />
      </DialogFooter>
    </Dialog>
  )
}

function ParameterInput(props: {
  readonly index: number
  readonly parameter: ICustomCommandParameter
  readonly onChanged: (index: number, value: string) => void
}) {
  const onValue = React.useCallback(
    (value: string) => props.onChanged(props.index, value),
    [props]
  )
  return (
    <TextBox
      label={`$${props.parameter.name}`}
      value={props.parameter.value}
      onValueChanged={onValue}
      autoFocus={props.index === 0}
    />
  )
}
