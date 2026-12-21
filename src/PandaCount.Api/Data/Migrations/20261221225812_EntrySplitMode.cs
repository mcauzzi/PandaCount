using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace PandaCount.Api.Data.Migrations
{
    /// <inheritdoc />
    public partial class EntrySplitMode : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "weight",
                table: "entry_shares",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "split_mode",
                table: "entries",
                type: "character varying(10)",
                maxLength: 10,
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "ck_entry_shares_weight",
                table: "entry_shares",
                sql: "weight >= 1");

            migrationBuilder.AddCheckConstraint(
                name: "ck_entries_split_mode",
                table: "entries",
                sql: "split_mode IN ('equal', 'weights', 'exact')");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropCheckConstraint(
                name: "ck_entry_shares_weight",
                table: "entry_shares");

            migrationBuilder.DropCheckConstraint(
                name: "ck_entries_split_mode",
                table: "entries");

            migrationBuilder.DropColumn(
                name: "weight",
                table: "entry_shares");

            migrationBuilder.DropColumn(
                name: "split_mode",
                table: "entries");
        }
    }
}
