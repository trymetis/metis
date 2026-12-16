package main

import (
	"github.com/spf13/cobra"
)

func newUserConnectS3Command(flags *userConnectFlags) *cobra.Command {
	bucket := ""
	prefix := ""
	cmd := &cobra.Command{
		Use:   "s3 EMAIL",
		Short: "Connect a drive on an S3 server entry",
		Long: `Connect a drive on an S3 server entry for the user EMAIL; the entry holds the access keys.

Standard input: the user's account password, then a current authenticator code.`,
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return flags.run(cmd.Context(), args[0], "s3", func(*secretReader) (map[string]any, error) {
				fields := map[string]any{"bucket": bucket}
				if prefix != "" {
					fields["prefix"] = prefix
				}
				return fields, nil
			})
		},
	}
	cmd.Flags().StringVar(&bucket, "bucket", "", "the bucket")
	cmd.Flags().StringVar(&prefix, "prefix", "", "a folder inside the bucket to use as the drive's top")
	_ = cmd.MarkFlagRequired("bucket")
	return cmd
}
